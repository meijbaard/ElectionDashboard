// De hele aanmeld- en toegangsketen tegen een echte MariaDB.
//
// Draait alleen met TOETS_DB_HOST (zie scripts/test.sh en de CI): zonder
// database wordt hij hardop overgeslagen. De database wordt leeggemaakt, dus
// de naam moet "toets" bevatten; al het andere weigert hij.
//
//   docker run -d --name vd-toetsdb -p 127.0.0.1:3307:3306 \
//     -e MARIADB_ROOT_PASSWORD=… -e MARIADB_DATABASE=verkiezingen_toets \
//     -e MARIADB_USER=toets -e MARIADB_PASSWORD=… mariadb:11.8.9
//   TOETS_DB_HOST=127.0.0.1 TOETS_DB_PORT=3307 TOETS_DB_NAME=verkiezingen_toets \
//     TOETS_DB_USER=toets TOETS_DB_PASSWORD=… node --test keten.test.mjs
//
// Alle gemeenten, partijen en mensen zijn verzonnen (testdata/).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { maakPool, totpCode, sha256 } from './lib.mjs';
import { migreer } from './migraties.mjs';
import { maakKluis } from './sleutellib.mjs';
import { maakRegister } from './registerlib.mjs';
import { maakApp, leesConfig } from './app.mjs';
import { maakTotpReplayWacht } from './sessielib.mjs';
import { voerUit } from './scripts/gebruiker.mjs';

const omgeving = process.env;
const heeftDb = Boolean(omgeving.TOETS_DB_HOST);
const ORIGIN = 'https://toets.voorbeeld.nl';
const WACHTWOORD = 'vier losse woorden als zin';

// ─── EEN NAGEBOOTSTE PASSKEY ─────────────────────────────────────────────────
// Doet wat een authenticator doet: een sleutelpaar maken, en een uitdaging
// ondertekenen. Genoeg om de registratie en de aanmelding echt te laten
// controleren door de bibliotheek, zonder browser.
const b64u = (buf) => Buffer.from(buf).toString('base64url');
function cbor(waarde) {
  const kop = (soort, n) => (n < 24 ? Buffer.from([(soort << 5) | n])
    : n < 256 ? Buffer.from([(soort << 5) | 24, n]) : Buffer.from([(soort << 5) | 25, n >> 8, n & 255]));
  if (typeof waarde === 'number') return waarde >= 0 ? kop(0, waarde) : kop(1, -1 - waarde);
  if (Buffer.isBuffer(waarde)) return Buffer.concat([kop(2, waarde.length), waarde]);
  if (typeof waarde === 'string') return Buffer.concat([kop(3, Buffer.byteLength(waarde)), Buffer.from(waarde)]);
  if (waarde instanceof Map) return Buffer.concat([kop(5, waarde.size), ...[...waarde].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
  throw new Error('onbekend type');
}
function maakPasskey(rpId = new URL(ORIGIN).hostname) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const id = crypto.randomBytes(32);
  const rpHash = crypto.createHash('sha256').update(rpId).digest();
  let teller = 0;
  const clientData = (type, challenge, origin) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  return {
    id: b64u(id),
    registreer(opties, origin = ORIGIN) {
      const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const lengte = Buffer.alloc(2); lengte.writeUInt16BE(id.length);
      const authData = Buffer.concat([rpHash, Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), lengte, id, cose]);
      const attest = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
      return {
        id: b64u(id), rawId: b64u(id), type: 'public-key', clientExtensionResults: {},
        response: { clientDataJSON: b64u(clientData('webauthn.create', opties.challenge, origin)), attestationObject: b64u(attest), transports: ['internal'] },
      };
    },
    meldAan(opties, { origin = ORIGIN, metVerificatie = true } = {}) {
      teller += 1;
      const tel = Buffer.alloc(4); tel.writeUInt32BE(teller);
      const authData = Buffer.concat([rpHash, Buffer.from([metVerificatie ? 0x05 : 0x01]), tel]);
      const cd = clientData('webauthn.get', opties.challenge, origin);
      const handtekening = crypto.sign('sha256', Buffer.concat([authData, crypto.createHash('sha256').update(cd).digest()]), privateKey);
      return {
        id: b64u(id), rawId: b64u(id), type: 'public-key', clientExtensionResults: {},
        response: { clientDataJSON: b64u(cd), authenticatorData: b64u(authData), signature: b64u(handtekening) },
      };
    },
  };
}

// ─── EEN BEZOEKER MET EEN COOKIEPOT ──────────────────────────────────────────
function maakBezoeker(basis) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    set cookie(waarde) { cookie = waarde; },
    async vraag(methode, pad, body, koppen = {}) {
      const antwoord = await fetch(basis + pad, {
        method: methode,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
          ...koppen,
        },
        body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
      });
      for (const regel of antwoord.headers.getSetCookie()) {
        const paar = regel.split(';')[0];
        cookie = paar.endsWith('=') ? '' : paar;
      }
      const tekst = await antwoord.text();
      let json = null;
      try { json = JSON.parse(tekst); } catch { /* geen JSON */ }
      return { status: antwoord.status, json, tekst, koppen: antwoord.headers };
    },
    get: function (pad, koppen) { return this.vraag('GET', pad, undefined, koppen); },
    post: function (pad, body = {}, koppen) { return this.vraag('POST', pad, body, koppen); },
  };
}

describe('de keten tegen een echte database', { skip: heeftDb ? false : 'geen TOETS_DB_HOST: de ketentoets is overgeslagen' }, () => {
  let db, server, basis, app, c;
  const verzonden = [];
  const geheimen = new Map();          // e-mailadres → TOTP-geheim
  const backupCodes = new Map();       // e-mailadres → codes
  const pad = (slug, partij) => `/partij-data/${slug}/${partij}/kansen.json`;

  const bezoeker = () => maakBezoeker(basis);
  const laatsteMail = (naar) => [...verzonden].reverse().find((m) => m.naar === naar);
  const linkUit = (mail) => mail.tekst.match(/https:\/\/\S+/)[0];
  const tokenUit = (link) => link.split('#')[1].split('=')[1];
  const verseReplay = () => { c.replay = maakTotpReplayWacht(); };
  const check = (b, slug, partij) => b.get('/api/partijcheck', { 'X-Original-Path': pad(slug, partij) });

  /** Kiest een wachtwoord met de link uit de laatste mail en stelt de code-app in. */
  async function neemAan(email, link = linkUit(laatsteMail(email))) {
    const b = bezoeker();
    const token = tokenUit(link);
    assert.equal((await b.post('/api/toegang/wachtwoord', { token, wachtwoord: WACHTWOORD })).status, 200);
    const login = await b.post('/api/login', { email, wachtwoord: WACHTWOORD });
    assert.equal(login.json.stap, 'setup');
    const start = await b.post('/api/setup/totp-start', { ticket: login.json.ticket });
    geheimen.set(email, start.json.geheim);
    const klaar = await b.post('/api/setup/totp', { ticket: login.json.ticket, code: totpCode(start.json.geheim) });
    assert.equal(klaar.status, 200, klaar.tekst);
    backupCodes.set(email, klaar.json.backupCodes);
    return b;
  }

  /** Logt in met wachtwoord en een verse TOTP-code. */
  async function logIn(email, wachtwoord = WACHTWOORD) {
    verseReplay();
    const b = bezoeker();
    const login = await b.post('/api/login', { email, wachtwoord });
    assert.equal(login.json?.stap, 'tweede', login.tekst);
    const klaar = await b.post('/api/login/code', { ticket: login.json.ticket, code: totpCode(geheimen.get(email)) });
    assert.equal(klaar.status, 200, klaar.tekst);
    return b;
  }

  async function nodigUit(beheerder, slug, gegevens) {
    return beheerder.post(`/api/beheer/gemeenten/${slug}/mensen`, gegevens);
  }

  before(async () => {
    const naam = omgeving.TOETS_DB_NAME ?? '';
    assert.match(naam, /toets/, 'de toetsdatabase moet "toets" in de naam hebben: hij wordt leeggemaakt');
    db = await maakPool({
      DB_HOST: omgeving.TOETS_DB_HOST, DB_PORT: omgeving.TOETS_DB_PORT, DB_NAME: naam,
      DB_USER: omgeving.TOETS_DB_USER, DB_PASSWORD: omgeving.TOETS_DB_PASSWORD,
    });
    // Wachten tot de database er is (een net gestarte container), dan leegmaken.
    for (let poging = 0; ; poging++) {
      try { await db.query('SELECT 1'); break; }
      catch (e) { if (poging > 60) throw e; await new Promise((r) => setTimeout(r, 1000)); }
    }
    await db.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const tabel of ['audit_log', 'toegangstokens', 'passkeys', 'sessies', 'koppelingen', 'gebruikers', 'gemeenten', 'schema_migraties']) {
      await db.query(`DROP TABLE IF EXISTS ${tabel}`);
    }
    await db.query('SET FOREIGN_KEY_CHECKS = 1');

    const eerste = await migreer(db, { log: () => {} });
    assert.deepEqual(eerste, ['001_basis']);
    assert.deepEqual(await migreer(db, { log: () => {} }), [], 'een tweede keer migreren doet niets');

    const register = maakRegister(fileURLToPath(new URL('./testdata/data', import.meta.url)));
    assert.equal(await register.synchroniseer(db), 2);
    assert.equal(await register.synchroniseer(db), 2, 'nog eens overnemen maakt geen dubbele gemeenten');
    assert.equal((await db.query('SELECT COUNT(*) n FROM gemeenten'))[0].n, 2);

    const config = leesConfig({ BASE_URL: ORIGIN, PRODUCT_NAAM: 'Toetsdashboard' });
    const mail = { ingesteld: true, product: config.product, stuur: async (m) => { verzonden.push(m); } };
    app = maakApp({ db, mail, register, kluis: maakKluis('een-geheim-van-minstens-tweeendertig-tekens'), config, log: () => {} });
    c = app.context;
    await new Promise((klaar) => { server = app.listen(0, '127.0.0.1', klaar); });
    basis = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((klaar) => server?.close(klaar) ?? klaar());
    await db?.end();
  });

  // ─── ZONDER SESSIE ─────────────────────────────────────────────────────────

  test('zonder sessie: niet ingelogd, de poort dicht, schrijven geweigerd', async () => {
    const b = bezoeker();
    const ik = await b.get('/api/ik');
    assert.equal(ik.status, 200);
    assert.deepEqual(ik.json, { ingelogd: false });
    assert.equal(ik.koppen.get('cache-control'), 'no-store');
    assert.equal(ik.koppen.get('x-powered-by'), null);
    assert.equal((await check(b, 'voorbeeldstad', 'lokaal-belang')).status, 401);
    assert.equal((await b.get('/api/gezond')).json.ok, true);
    for (const adres of ['/api/passkeys', '/api/beheer/bereik', '/api/beheer/gebruikers', '/api/beheer/audit', '/api/beheer/gemeenten/voorbeeldstad/mensen']) {
      assert.equal((await b.get(adres)).status, 401, adres);
    }
    for (const adres of ['/api/beveiliging/herbevestig', '/api/beveiliging/backup-codes', '/api/passkeys', '/api/beheer/gemeenten/voorbeeldstad/mensen']) {
      assert.equal((await b.post(adres, {})).status, 401, adres);
    }
    assert.equal((await b.vraag('PUT', '/api/ik', { naam: 'Iemand' })).status, 401);
    assert.equal((await b.vraag('DELETE', '/api/passkeys/1')).status, 401);
    assert.equal((await b.get('/api/bestaat-niet')).status, 404);
    // Een sessiecookie dat niet bestaat, is geen sessie.
    b.cookie = '__Host-sessie=verzonnen-token';
    assert.deepEqual((await b.get('/api/ik')).json, { ingelogd: false });
    b.cookie = `__Host-sessie=${'x'.repeat(5000)}`;
    assert.deepEqual((await b.get('/api/ik')).json, { ingelogd: false });
  });

  test('een schrijfverzoek moet JSON zijn en van ons eigen adres komen', async () => {
    const b = bezoeker();
    const formulier = await b.vraag('POST', '/api/login', 'email=a&wachtwoord=b', { 'Content-Type': 'application/x-www-form-urlencoded' });
    assert.equal(formulier.status, 415);
    const tekst = await b.vraag('POST', '/api/login', '{"email":"a"}', { 'Content-Type': 'text/plain' });
    assert.equal(tekst.status, 415);
    const vreemd = await b.post('/api/login', { email: 'a@voorbeeld.nl', wachtwoord: 'x' }, { Origin: 'https://kwaad.voorbeeld.org' });
    assert.equal(vreemd.status, 403);
    const kapot = await b.vraag('POST', '/api/login', '{geen json', { 'Content-Type': 'application/json' });
    assert.equal(kapot.status, 400);
    const groot = await b.vraag('POST', '/api/login', JSON.stringify({ email: 'x'.repeat(200_000) }), { 'Content-Type': 'application/json' });
    assert.equal(groot.status, 400);
    const eigen = await b.post('/api/login', { email: 'niemand@voorbeeld.nl', wachtwoord: 'iets' }, { Origin: ORIGIN });
    assert.equal(eigen.status, 401, 'ons eigen adres mag');
  });

  // ─── DE EERSTE BEHEERDER ───────────────────────────────────────────────────

  test('de eerste beheerder: script → link → wachtwoord → verplichte tweede stap', async () => {
    const regels = [];
    const link = await voerUit(db, c.config, 'beheerder', ['Beheer@Voorbeeld.nl', 'Bea Beheer'], (r) => regels.push(r));
    assert.match(link, /^https:\/\/toets\.voorbeeld\.nl\/login#uitnodiging=[\w-]{43}$/);
    const token = tokenUit(link);
    // In de database staat alleen de hash van het token.
    const [rij] = await db.query('SELECT token_hash FROM toegangstokens');
    assert.equal(rij.token_hash, sha256(token));

    const b = bezoeker();
    const info = await b.post('/api/toegang/token', { token });
    assert.deepEqual(info.json, { doel: 'uitnodiging', naam: 'Bea Beheer', email: 'beheer@voorbeeld.nl' });

    // Zonder wachtwoord kan niemand inloggen, ook niet met een leeg of geraden wachtwoord.
    assert.equal((await b.post('/api/login', { email: 'beheer@voorbeeld.nl', wachtwoord: 'null' })).status, 401);

    assert.equal((await b.post('/api/toegang/wachtwoord', { token, wachtwoord: 'kort' })).status, 400);
    assert.equal((await b.post('/api/toegang/wachtwoord', { token, wachtwoord: WACHTWOORD })).status, 200);
    assert.equal((await b.post('/api/toegang/wachtwoord', { token, wachtwoord: `${WACHTWOORD} nog eens` })).status, 404, 'de link werkt één keer');
    assert.equal((await b.post('/api/toegang/token', { token })).status, 404);

    // Het wachtwoord klopt, maar dat levert geen sessie op: eerst de tweede stap.
    const login = await b.post('/api/login', { email: 'Beheer@voorbeeld.nl ', wachtwoord: WACHTWOORD });
    assert.equal(login.status, 200);
    assert.equal(login.json.stap, 'setup');
    assert.equal(b.cookie, '', 'nog geen cookie');
    assert.deepEqual((await b.get('/api/ik')).json, { ingelogd: false });

    const start = await b.post('/api/setup/totp-start', { ticket: login.json.ticket });
    assert.match(start.json.geheim, /^[A-Z2-7]{32}$/);
    assert.match(start.json.otpauth, /^otpauth:\/\/totp\/Toetsdashboard%3Abeheer%40voorbeeld\.nl\?secret=/);
    assert.match(start.json.qr, /^data:image\/svg\+xml;base64,/);
    assert.equal((await b.post('/api/setup/totp', { ticket: login.json.ticket, code: '000000' })).status, 400);
    const [nogNiet] = await db.query('SELECT totp_geheim FROM gebruikers WHERE email = ?', ['beheer@voorbeeld.nl']);
    assert.equal(nogNiet.totp_geheim, null, 'een geheim zonder juiste code wordt niet opgeslagen');

    const klaar = await b.post('/api/setup/totp', { ticket: login.json.ticket, code: totpCode(start.json.geheim) });
    assert.equal(klaar.status, 200);
    assert.equal(klaar.json.backupCodes.length, 10);
    assert.match(klaar.koppen.getSetCookie()[0], /^__Host-sessie=[\w-]{43}; Path=\/; Max-Age=604800; HttpOnly; SameSite=Lax; Secure$/);
    geheimen.set('beheer@voorbeeld.nl', start.json.geheim);
    backupCodes.set('beheer@voorbeeld.nl', klaar.json.backupCodes);

    const ik = (await b.get('/api/ik')).json;
    assert.equal(ik.ingelogd, true);
    assert.equal(ik.beheerder, true);
    assert.equal(ik.beheert, true);
    assert.deepEqual(ik.toegang, []);
    assert.deepEqual(ik.factoren, { totp: true, passkeys: 0, backupCodes: 10 });

    // Wat er in de database staat, is niet het geheim, het wachtwoord of het token zelf.
    const [g] = await db.query('SELECT wachtwoord_hash, totp_geheim, backup_codes FROM gebruikers WHERE email = ?', ['beheer@voorbeeld.nl']);
    assert.match(g.wachtwoord_hash, /^\$argon2id\$/);
    assert.ok(!g.totp_geheim.includes(start.json.geheim));
    assert.equal(g.totp_geheim.split(':').length, 3);
    assert.ok(!g.backup_codes.includes(klaar.json.backupCodes[0]));
    const [s] = await db.query('SELECT token_hash FROM sessies');
    assert.equal(s.token_hash, sha256(b.cookie.split('=')[1]));

    // Het setup-ticket is op: er komt geen tweede factor bij via dezelfde weg.
    assert.equal((await b.post('/api/setup/totp-start', { ticket: login.json.ticket })).status, 401);
  });

  test('inloggen: de code is verplicht, één keer bruikbaar, en een ticket is geen sessie', async () => {
    const email = 'beheer@voorbeeld.nl';
    verseReplay();
    const b = bezoeker();
    const login = await b.post('/api/login', { email, wachtwoord: WACHTWOORD });
    assert.equal(login.json.stap, 'tweede');
    assert.deepEqual(login.json.kan, { code: true, passkey: false });
    assert.equal(b.cookie, '');
    // Het ticket van de tweede stap is geen setup-ticket en andersom.
    assert.equal((await b.post('/api/setup/totp-start', { ticket: login.json.ticket })).status, 401);
    assert.equal((await b.post('/api/login/code', { ticket: login.json.ticket, code: '123456' })).status, 401);
    assert.equal((await b.post('/api/login/code', { ticket: 'verzonnen', code: totpCode(geheimen.get(email)) })).status, 401);

    const code = totpCode(geheimen.get(email));
    assert.equal((await b.post('/api/login/code', { ticket: login.json.ticket, code })).status, 200);
    assert.equal((await b.get('/api/ik')).json.ingelogd, true);
    assert.equal((await b.post('/api/login/code', { ticket: login.json.ticket, code })).status, 401, 'het ticket is verbruikt');

    // Dezelfde code nog eens, in een nieuwe aanmelding: geweigerd (afgekeken code).
    const b2 = bezoeker();
    const login2 = await b2.post('/api/login', { email, wachtwoord: WACHTWOORD });
    assert.equal((await b2.post('/api/login/code', { ticket: login2.json.ticket, code })).status, 401);
    assert.equal(b2.cookie, '');

    // Een backup-code werkt één keer, in welke opmaak dan ook.
    const backup = backupCodes.get(email)[0];
    const metBackup = await b2.post('/api/login/code', { ticket: login2.json.ticket, code: backup.toLowerCase().replace('-', ' ') });
    assert.equal(metBackup.status, 200);
    assert.equal(metBackup.json.backupCodesOver, 9);
    const b3 = bezoeker();
    const login3 = await b3.post('/api/login', { email, wachtwoord: WACHTWOORD });
    assert.equal((await b3.post('/api/login/code', { ticket: login3.json.ticket, code: backup })).status, 401, 'verbruikt');
  });

  test('een onbekend adres en een fout wachtwoord geven hetzelfde antwoord', async () => {
    const b = bezoeker();
    const onbekend = await b.post('/api/login', { email: 'bestaat-niet@voorbeeld.nl', wachtwoord: WACHTWOORD });
    const fout = await b.post('/api/login', { email: 'beheer@voorbeeld.nl', wachtwoord: 'een heel ander wachtwoord' });
    assert.equal(onbekend.status, 401);
    assert.equal(fout.status, 401);
    assert.deepEqual(onbekend.json, fout.json);
    assert.equal((await b.post('/api/login', {})).status, 400);
    assert.equal((await b.post('/api/login', { email: { $ne: '' }, wachtwoord: { $ne: '' } })).status, 400);
    assert.equal((await b.post('/api/login', { email: 'beheer@voorbeeld.nl', wachtwoord: ['a'] })).status, 400);
    c.slot.gelukt({ naam: 'beheer@voorbeeld.nl', gebruikerId: 1 });
  });

  // ─── UITNODIGEN EN DE GRENS TUSSEN GEMEENTEN EN PARTIJEN ───────────────────

  test('de beheerder nodigt mensen uit; de poort volgt gemeente én partij', async () => {
    const beheer = await logIn('beheer@voorbeeld.nl');
    const bereik = (await beheer.get('/api/beheer/bereik')).json;
    assert.equal(bereik.beheerder, true);
    assert.deepEqual(bereik.gemeenten.map((g) => g.slug), ['proefdorp', 'voorbeeldstad']);
    assert.deepEqual(bereik.gemeenten[1].partijen.map((p) => p.id), ['lokaal-belang', 'dorpspartij', 'samen-verder'],
      'een partij die bij de laatste raadsverkiezing niet meedeed heeft geen campagnedeel, een combinatie zonder vooruitblik ook niet');
    assert.deepEqual(bereik.gemeenten[1].partijen[2],
      { id: 'samen-verder', naam: 'Samen Verder', onderdelen: ['lokaal-belang', 'dorpspartij'], vooruitblik: true });
    assert.deepEqual(bereik.gemeenten[0].partijen.map((p) => p.id), ['lokaal-belang', 'dorpspartij'],
      'in Proefdorp is dezelfde combinatie niet aangekondigd');

    const mensen = [
      ['voorbeeldstad', { email: 'anna@voorbeeld.nl', naam: 'Anna Lokaal', rol: 'partij_beheerder', partij: 'lokaal-belang' }],
      ['voorbeeldstad', { email: 'daan@voorbeeld.nl', naam: 'Daan Dorp', rol: 'partij_lid', partij: 'dorpspartij' }],
      ['proefdorp', { email: 'petra@voorbeeld.nl', naam: 'Petra Proef', rol: 'partij_lid', partij: 'lokaal-belang' }],
      ['proefdorp', { email: 'griffie@voorbeeld.nl', naam: 'Gerrit Griffie', rol: 'partij_lid', partij: null }],
    ];
    for (const [slug, gegevens] of mensen) {
      const r = await nodigUit(beheer, slug, gegevens);
      assert.equal(r.status, 201, r.tekst);
      const mail = laatsteMail(gegevens.email);
      assert.match(mail.onderwerp, /Uitnodiging/);
      assert.match(mail.tekst, /Bea Beheer heeft een account voor je klaargezet/);
    }
    // Wat niet bestaat of niet klopt, wordt geweigerd.
    assert.equal((await nodigUit(beheer, 'voorbeeldstad', { email: 'x@voorbeeld.nl', naam: 'X Ix', rol: 'partij_lid', partij: 'oude-partij' })).status, 403);
    // Een combinatie zonder vooruitblik heeft geen campagnedeel, ook niet voor de platformbeheerder.
    assert.equal((await nodigUit(beheer, 'voorbeeldstad', { email: 'x@voorbeeld.nl', naam: 'X Ix', rol: 'partij_lid', partij: 'oud-verbond' })).status, 403);
    assert.equal((await nodigUit(beheer, 'proefdorp', { email: 'x@voorbeeld.nl', naam: 'X Ix', rol: 'partij_lid', partij: 'dorp-en-belang' })).status, 403);
    assert.equal((await nodigUit(beheer, 'voorbeeldstad', { email: 'x@voorbeeld.nl', naam: 'X Ix', rol: 'admin', partij: 'dorpspartij' })).status, 403);
    assert.equal((await nodigUit(beheer, 'voorbeeldstad', { email: 'geen adres', naam: 'X Ix', rol: 'partij_lid', partij: 'dorpspartij' })).status, 400);
    assert.equal((await nodigUit(beheer, 'voorbeeldstad', { email: 'x@voorbeeld.nl', naam: '', rol: 'partij_lid', partij: 'dorpspartij' })).status, 400);
    assert.equal((await nodigUit(beheer, 'voorbeeldstad', { email: 'x@voorbeeld.nl', naam: 'X Ix', rol: 'partij_lid', partij: '../proefdorp' })).status, 400);
    assert.equal((await nodigUit(beheer, 'bestaat-niet', { email: 'x@voorbeeld.nl', naam: 'X Ix', rol: 'partij_lid', partij: 'dorpspartij' })).status, 403);
    assert.equal((await db.query('SELECT COUNT(*) n FROM gebruikers WHERE email = ?', ['x@voorbeeld.nl']))[0].n, 0);

    const anna = await neemAan('anna@voorbeeld.nl');
    const daan = await neemAan('daan@voorbeeld.nl');
    const petra = await neemAan('petra@voorbeeld.nl');
    const griffie = await neemAan('griffie@voorbeeld.nl');

    // Lokaal Belang gaat in Voorbeeldstad samen verder met de Dorpspartij: de
    // gezamenlijke kaart komt mee, als alleen kijken.
    assert.deepEqual((await anna.get('/api/ik')).json.toegang, [
      { gemeente: 'voorbeeldstad', gemeenteNaam: 'Voorbeeldstad', partij: 'lokaal-belang', partijNaam: 'Lokaal Belang', rol: 'partij_beheerder' },
      { gemeente: 'voorbeeldstad', gemeenteNaam: 'Voorbeeldstad', partij: 'samen-verder', partijNaam: 'Samen Verder', rol: 'partij_lid', viaOnderdelen: ['lokaal-belang'] },
    ]);
    assert.deepEqual((await petra.get('/api/ik')).json.toegang,
      [{ gemeente: 'proefdorp', gemeenteNaam: 'Proefdorp', partij: 'lokaal-belang', partijNaam: 'Lokaal Belang', rol: 'partij_lid' }],
      'zonder aangekondigde samenvoeging komt er niets bij');
    assert.equal((await anna.get('/api/ik')).json.beheerder, false);
    assert.equal((await daan.get('/api/ik')).json.beheert, false);

    // Wie mag welk bestand? Elke combinatie van bezoeker, gemeente en partij.
    // De laatste drie kolommen zijn combinaties. Alleen samen-verder is een
    // aangekondigde samenvoeging: die kaart zien ook de leden van de
    // onderdelen. oud-verbond en dorp-en-belang hebben geen campagnedeel en
    // zijn voor de poort een onbekende partij. (Wie alles in de gemeente mag
    // zien krijgt ook daar 204 van de poort; nginx vindt dan geen bestand.)
    const verwacht = [
      //            voorbeeldstad                proefdorp                    voorbeeldstad               proefdorp
      //            lokaal-belang  dorpspartij   lokaal-belang  dorpspartij   samen-verder  oud-verbond   dorp-en-belang
      [beheer,  [204, 204, 204, 204, 204, 204, 204]],
      [anna,    [204, 403, 403, 403, 204, 403, 403]],
      [daan,    [403, 204, 403, 403, 204, 403, 403]],
      [petra,   [403, 403, 204, 403, 403, 403, 403]],
      [griffie, [403, 403, 204, 204, 403, 403, 204]],
      [bezoeker(), [401, 401, 401, 401, 401, 401, 401]],
    ];
    const doelen = [['voorbeeldstad', 'lokaal-belang'], ['voorbeeldstad', 'dorpspartij'], ['proefdorp', 'lokaal-belang'], ['proefdorp', 'dorpspartij'],
      ['voorbeeldstad', 'samen-verder'], ['voorbeeldstad', 'oud-verbond'], ['proefdorp', 'dorp-en-belang']];
    for (const [wie, statussen] of verwacht) {
      const gekregen = [];
      for (const [slug, partij] of doelen) gekregen.push((await check(wie, slug, partij)).status);
      assert.deepEqual(gekregen, statussen);
    }

    // Omwegen in het pad, of een pad dat de poort niet kent: dicht, ook voor de beheerder.
    for (const omweg of [
      '/partij-data/voorbeeldstad/lokaal-belang/../dorpspartij/kansen.json',
      '/partij-data/voorbeeldstad/lokaal-belang/%2e%2e/%2e%2e/proefdorp/lokaal-belang/kansen.json',
      '/partij-data/voorbeeldstad//dorpspartij/kansen.json',
      '/partij-data/voorbeeldstad/kansen.json',
      '/partij-data/voorbeeldstad/lokaal-belang/',
      // Via de gezamenlijke kaart, die Anna wel mag zien, naar die van het andere onderdeel.
      '/partij-data/voorbeeldstad/samen-verder/../dorpspartij/kansen.json',
      '/partij-data/voorbeeldstad/samen-verder/%2e%2e/oud-verbond/kansen.json',
    ]) {
      assert.equal((await anna.get('/api/partijcheck', { 'X-Original-Path': omweg })).status, 403, omweg);
    }
    assert.equal((await beheer.get('/api/partijcheck', { 'X-Original-Path': '/partij-data/voorbeeldstad/' })).status, 403);
    assert.equal((await beheer.get('/api/partijcheck')).status, 403, 'zonder pad is er niets om open te doen');
  });

  test('een partijbeheerder ziet en beheert alleen de leden van zijn eigen partij', async () => {
    const anna = await logIn('anna@voorbeeld.nl');
    const bereik = (await anna.get('/api/beheer/bereik')).json;
    assert.equal(bereik.beheerder, false);
    assert.deepEqual(bereik.gemeenten, [{ slug: 'voorbeeldstad', naam: 'Voorbeeldstad', allePartijen: false, partijen: [{ id: 'lokaal-belang', naam: 'Lokaal Belang' }] }]);

    // Een lid van de eigen partij uitnodigen mag.
    const eigen = await nodigUit(anna, 'voorbeeldstad', { email: 'lars@voorbeeld.nl', naam: 'Lars Lid', rol: 'partij_lid', partij: 'lokaal-belang' });
    assert.equal(eigen.status, 201, eigen.tekst);
    // Alles daarbuiten niet: een andere partij, alle partijen, een beheerder, een andere gemeente.
    const buiten = [
      ['voorbeeldstad', { partij: 'dorpspartij', rol: 'partij_lid' }],
      ['voorbeeldstad', { partij: null, rol: 'partij_lid' }],
      ['voorbeeldstad', { partij: 'lokaal-belang', rol: 'partij_beheerder' }],
      ['proefdorp', { partij: 'lokaal-belang', rol: 'partij_lid' }],
    ];
    for (const [slug, deel] of buiten) {
      const r = await nodigUit(anna, slug, { email: 'indringer@voorbeeld.nl', naam: 'In Dringer', ...deel });
      assert.equal(r.status, 403, JSON.stringify(deel));
    }
    assert.equal((await db.query('SELECT COUNT(*) n FROM gebruikers WHERE email = ?', ['indringer@voorbeeld.nl']))[0].n, 0);

    // De lijst toont alleen de eigen partij: niet wie er bij de Dorpspartij zit.
    const lijst = (await anna.get('/api/beheer/gemeenten/voorbeeldstad/mensen')).json.mensen;
    assert.deepEqual(lijst.map((m) => m.email).sort(), ['anna@voorbeeld.nl', 'lars@voorbeeld.nl']);
    assert.equal(lijst.find((m) => m.email === 'lars@voorbeeld.nl').magIntrekken, true);
    assert.equal(lijst.find((m) => m.email === 'anna@voorbeeld.nl').magIntrekken, false);
    assert.equal(lijst.find((m) => m.email === 'lars@voorbeeld.nl').aangenomen, false);
    assert.equal((await anna.get('/api/beheer/gemeenten/proefdorp/mensen')).status, 403);
    assert.equal((await anna.get('/api/beheer/gebruikers')).status, 403);
    assert.equal((await anna.get('/api/beheer/audit')).status, 403);

    // De koppeling van iemand anders is via het id niet te raken: niet in een
    // andere partij, niet via het adres van een andere gemeente.
    const alle = await db.query(
      'SELECT k.id, u.email, g.slug FROM koppelingen k JOIN gebruikers u ON u.id = k.gebruiker_id JOIN gemeenten g ON g.id = k.gemeente_id');
    const idVan = (email) => alle.find((k) => k.email === email).id;
    assert.equal((await anna.vraag('DELETE', `/api/beheer/gemeenten/voorbeeldstad/mensen/${idVan('daan@voorbeeld.nl')}`)).status, 404);
    assert.equal((await anna.vraag('DELETE', `/api/beheer/gemeenten/voorbeeldstad/mensen/${idVan('petra@voorbeeld.nl')}`)).status, 404);
    assert.equal((await anna.vraag('DELETE', `/api/beheer/gemeenten/proefdorp/mensen/${idVan('petra@voorbeeld.nl')}`)).status, 403);
    assert.equal((await anna.vraag('DELETE', `/api/beheer/gemeenten/voorbeeldstad/mensen/${idVan('anna@voorbeeld.nl')}`)).status, 409, 'niet je eigen toegang');
    assert.equal((await anna.post(`/api/beheer/gemeenten/voorbeeldstad/mensen/${idVan('daan@voorbeeld.nl')}/uitnodiging`)).status, 404);
    assert.equal((await db.query('SELECT COUNT(*) n FROM koppelingen'))[0].n, alle.length, 'er is niets verwijderd');

    // Een gewoon lid beheert niets.
    const daan = await logIn('daan@voorbeeld.nl');
    assert.equal((await daan.get('/api/beheer/gemeenten/voorbeeldstad/mensen')).status, 403);
    assert.equal((await nodigUit(daan, 'voorbeeldstad', { email: 'y@voorbeeld.nl', naam: 'Y Grec', rol: 'partij_lid', partij: 'dorpspartij' })).status, 403);
    assert.deepEqual((await daan.get('/api/beheer/bereik')).json.gemeenten, []);

    // De uitnodiging opnieuw sturen maakt de oude link ongeldig.
    const oudeLink = linkUit(laatsteMail('lars@voorbeeld.nl'));
    assert.equal((await anna.post(`/api/beheer/gemeenten/voorbeeldstad/mensen/${idVan('lars@voorbeeld.nl')}/uitnodiging`)).status, 200);
    assert.equal((await bezoeker().post('/api/toegang/token', { token: tokenUit(oudeLink) })).status, 404);
    const lars = await neemAan('lars@voorbeeld.nl');
    assert.equal((await check(lars, 'voorbeeldstad', 'lokaal-belang')).status, 204);
    assert.equal((await anna.post(`/api/beheer/gemeenten/voorbeeldstad/mensen/${idVan('lars@voorbeeld.nl')}/uitnodiging`)).status, 409, 'al in gebruik');

    // Toegang intrekken werkt meteen, ook voor een sessie die nog openstaat.
    assert.equal((await anna.vraag('DELETE', `/api/beheer/gemeenten/voorbeeldstad/mensen/${idVan('lars@voorbeeld.nl')}`)).status, 200);
    assert.equal((await check(lars, 'voorbeeldstad', 'lokaal-belang')).status, 403);
    assert.deepEqual((await lars.get('/api/ik')).json.toegang, []);
  });

  test('een bestaand account krijgt er toegang bij zonder dat de uitnodiger iets over hem leert', async () => {
    const beheer = await logIn('beheer@voorbeeld.nl');
    const anna = await logIn('anna@voorbeeld.nl');
    // Petra heeft al een account in Proefdorp; Anna nodigt haar uit in Voorbeeldstad.
    const voor = verzonden.length;
    const r = await nodigUit(anna, 'voorbeeldstad', { email: 'Petra@voorbeeld.nl', naam: 'Een Andere Naam', rol: 'partij_lid', partij: 'lokaal-belang' });
    assert.equal(r.status, 201);
    assert.deepEqual(r.json, { ok: true }, 'hetzelfde antwoord als bij een nieuw adres');
    const mail = verzonden[verzonden.length - 1];
    assert.equal(verzonden.length, voor + 1);
    assert.match(mail.onderwerp, /Nieuwe toegang/);
    assert.match(mail.tekst, /Lokaal Belang in Voorbeeldstad/);
    assert.doesNotMatch(mail.tekst, /#uitnodiging=/, 'geen nieuwe wachtwoordlink voor een account dat al werkt');
    const [g] = await db.query('SELECT naam FROM gebruikers WHERE email = ?', ['petra@voorbeeld.nl']);
    assert.equal(g.naam, 'Petra Proef', 'de naam blijft zoals de eigenaar hem had');
    // In Anna's lijst staat Petra nu, met alleen deze koppeling.
    const lijst = (await anna.get('/api/beheer/gemeenten/voorbeeldstad/mensen')).json.mensen;
    assert.deepEqual(lijst.filter((m) => m.email === 'petra@voorbeeld.nl').map((m) => m.partij), ['lokaal-belang']);
    // Dezelfde uitnodiging nog eens: geen dubbele koppeling, geen tweede mail.
    assert.equal((await nodigUit(anna, 'voorbeeldstad', { email: 'petra@voorbeeld.nl', naam: 'Petra Proef', rol: 'partij_lid', partij: 'lokaal-belang' })).status, 201);
    assert.equal(verzonden.length, voor + 1);
    const petra = await logIn('petra@voorbeeld.nl');
    assert.equal((await check(petra, 'voorbeeldstad', 'lokaal-belang')).status, 204);
    assert.equal((await check(petra, 'voorbeeldstad', 'dorpspartij')).status, 403);
    // De beheerder ziet alle accounts met hun toegang.
    const accounts = (await beheer.get('/api/beheer/gebruikers')).json.gebruikers;
    assert.equal(accounts.find((a) => a.email === 'petra@voorbeeld.nl').toegang.length, 2);
    assert.equal(accounts.find((a) => a.email === 'beheer@voorbeeld.nl').isZelf, true);
    for (const a of accounts) assert.equal('wachtwoord_hash' in a || 'totp_geheim' in a || 'backup_codes' in a, false);
  });

  test('een aangekondigde samenvoeging: een onderdeel ziet de gezamenlijke kaart, en verder niets', async () => {
    const beheer = await logIn('beheer@voorbeeld.nl');
    const anna = await logIn('anna@voorbeeld.nl');       // beheerder van Lokaal Belang in Voorbeeldstad
    const daan = await logIn('daan@voorbeeld.nl');       // lid van de Dorpspartij in Voorbeeldstad
    const petra = await logIn('petra@voorbeeld.nl');     // lid van Lokaal Belang in Proefdorp én in Voorbeeldstad
    const stad = { gemeente: 'voorbeeldstad', gemeenteNaam: 'Voorbeeldstad' };
    const samen = (via) => ({ ...stad, partij: 'samen-verder', partijNaam: 'Samen Verder', rol: 'partij_lid', viaOnderdelen: via });
    const statussen = async (wie, doelen) => {
      const uit = [];
      for (const [slug, partij] of doelen) uit.push((await check(wie, slug, partij)).status);
      return uit;
    };
    const inDeStad = [['voorbeeldstad', 'lokaal-belang'], ['voorbeeldstad', 'dorpspartij'], ['voorbeeldstad', 'samen-verder'], ['voorbeeldstad', 'oud-verbond']];

    // Rechtstreeks aan de combinatie koppelen: dat doet de platformbeheerder.
    const r = await nodigUit(beheer, 'voorbeeldstad', { email: 'sam@voorbeeld.nl', naam: 'Sam Samen', rol: 'partij_lid', partij: 'samen-verder' });
    assert.equal(r.status, 201, r.tekst);
    const sam = await neemAan('sam@voorbeeld.nl');

    // Lid van onderdeel A: de eigen kaart en de gezamenlijke, niet die van B.
    assert.deepEqual(await statussen(anna, inDeStad), [204, 403, 204, 403]);
    assert.deepEqual(await statussen(daan, inDeStad), [403, 204, 204, 403]);
    // Lid van alleen de combinatie: de gezamenlijke kaart, niet die van A of B.
    assert.deepEqual(await statussen(sam, inDeStad), [403, 403, 204, 403]);
    assert.deepEqual((await sam.get('/api/ik')).json.toegang,
      [{ ...stad, partij: 'samen-verder', partijNaam: 'Samen Verder', rol: 'partij_lid' }]);
    assert.deepEqual((await daan.get('/api/ik')).json.toegang,
      [{ ...stad, partij: 'dorpspartij', partijNaam: 'Dorpspartij', rol: 'partij_lid' }, samen(['dorpspartij'])]);
    assert.equal((await daan.get('/api/ik')).json.beheert, false);
    // De gemeente telt: Petra ziet de gezamenlijke kaart in Voorbeeldstad door
    // haar koppeling dáár; in Proefdorp is dezelfde combinatie niet aangekondigd.
    assert.equal((await check(petra, 'voorbeeldstad', 'samen-verder')).status, 204);
    assert.equal((await check(petra, 'voorbeeldstad', 'dorpspartij')).status, 403);
    assert.equal((await check(petra, 'proefdorp', 'dorp-en-belang')).status, 403);
    assert.deepEqual((await petra.get('/api/ik')).json.toegang, [
      { gemeente: 'proefdorp', gemeenteNaam: 'Proefdorp', partij: 'lokaal-belang', partijNaam: 'Lokaal Belang', rol: 'partij_lid' },
      { ...stad, partij: 'lokaal-belang', partijNaam: 'Lokaal Belang', rol: 'partij_lid' },
      samen(['lokaal-belang']),
    ]);
    // Wat de platformbeheerder over accounts ziet, zijn de koppelingen zelf.
    const accounts = (await beheer.get('/api/beheer/gebruikers')).json.gebruikers;
    assert.deepEqual(accounts.find((a) => a.email === 'daan@voorbeeld.nl').toegang.map((t) => t.partij), ['dorpspartij']);

    // Kijken is geen beheren: de beheerder van een onderdeel laat niemand toe
    // bij de combinatie of bij het andere onderdeel, en ziet daar niemand.
    for (const deel of [{ partij: 'samen-verder', rol: 'partij_lid' }, { partij: 'samen-verder', rol: 'partij_beheerder' }, { partij: 'dorpspartij', rol: 'partij_lid' }]) {
      const geweigerd = await nodigUit(anna, 'voorbeeldstad', { email: 'indringer@voorbeeld.nl', naam: 'In Dringer', ...deel });
      assert.equal(geweigerd.status, 403, JSON.stringify(deel));
    }
    assert.equal((await db.query('SELECT COUNT(*) n FROM gebruikers WHERE email = ?', ['indringer@voorbeeld.nl']))[0].n, 0);
    assert.deepEqual((await anna.get('/api/beheer/bereik')).json.gemeenten[0].partijen, [{ id: 'lokaal-belang', naam: 'Lokaal Belang' }]);
    const lijst = (await anna.get('/api/beheer/gemeenten/voorbeeldstad/mensen')).json.mensen;
    assert.deepEqual([...new Set(lijst.map((m) => m.partij))], ['lokaal-belang']);
    assert.ok(!lijst.some((m) => m.email === 'sam@voorbeeld.nl'));
    const alle = await db.query(
      'SELECT k.id, u.email, k.partij FROM koppelingen k JOIN gebruikers u ON u.id = k.gebruiker_id JOIN gemeenten g ON g.id = k.gemeente_id');
    const vanSam = alle.find((k) => k.email === 'sam@voorbeeld.nl').id;
    assert.equal((await anna.vraag('DELETE', `/api/beheer/gemeenten/voorbeeldstad/mensen/${vanSam}`)).status, 404);
    assert.equal((await anna.post(`/api/beheer/gemeenten/voorbeeldstad/mensen/${vanSam}/uitnodiging`)).status, 404);
    assert.equal((await db.query('SELECT COUNT(*) n FROM koppelingen'))[0].n, alle.length, 'er is niets verwijderd');

    // Een lid dat de beheerder van een onderdeel toelaat, ziet de gezamenlijke
    // kaart erbij; wordt die ene koppeling ingetrokken, dan is ook die kaart
    // meteen dicht.
    assert.equal((await nodigUit(anna, 'voorbeeldstad', { email: 'lot@voorbeeld.nl', naam: 'Lot Lid', rol: 'partij_lid', partij: 'lokaal-belang' })).status, 201);
    const lot = await neemAan('lot@voorbeeld.nl');
    assert.deepEqual(await statussen(lot, inDeStad), [204, 403, 204, 403]);
    const mensen = (await anna.get('/api/beheer/gemeenten/voorbeeldstad/mensen')).json.mensen;
    const vanLot = mensen.find((m) => m.email === 'lot@voorbeeld.nl');
    assert.equal((await anna.vraag('DELETE', `/api/beheer/gemeenten/voorbeeldstad/mensen/${vanLot.id}`)).status, 200);
    assert.deepEqual(await statussen(lot, inDeStad), [403, 403, 403, 403]);
    assert.deepEqual((await lot.get('/api/ik')).json.toegang, []);
    // De koppeling van Sam aan de combinatie staat daar los van.
    assert.equal((await check(sam, 'voorbeeldstad', 'samen-verder')).status, 204);
  });

  // ─── DE EIGEN BEVEILIGING ──────────────────────────────────────────────────

  test('wie zijn tweede stap of wachtwoord wijzigt, bevestigt eerst zijn wachtwoord', async () => {
    const daan = await logIn('daan@voorbeeld.nl');
    assert.equal((await daan.get('/api/ik')).json.herbevestigd, false);
    for (const [methode, adres] of [['POST', '/api/passkeys/opties'], ['POST', '/api/beveiliging/totp-start'],
      ['POST', '/api/beveiliging/backup-codes'], ['DELETE', '/api/beveiliging/totp'], ['DELETE', '/api/passkeys/1']]) {
      const r = await daan.vraag(methode, adres, methode === 'POST' ? {} : undefined);
      assert.equal(r.status, 403, adres);
      assert.equal(r.json.herbevestigen, true);
    }
    assert.equal((await daan.post('/api/beveiliging/herbevestig', { wachtwoord: 'fout wachtwoord hier' })).status, 401);
    assert.equal((await daan.post('/api/beveiliging/herbevestig', { wachtwoord: WACHTWOORD })).status, 200);
    assert.equal((await daan.get('/api/ik')).json.herbevestigd, true);

    // De herbevestiging geldt voor deze sessie, niet voor een andere van hetzelfde account.
    const elders = await logIn('daan@voorbeeld.nl');
    assert.equal((await elders.post('/api/beveiliging/backup-codes')).status, 403);

    // En hij verloopt: na elf minuten moet het opnieuw.
    await db.query('UPDATE sessies SET herbevestigd_op = NOW() - INTERVAL 11 MINUTE WHERE token_hash = ?', [sha256(daan.cookie.split('=')[1])]);
    assert.equal((await daan.post('/api/beveiliging/backup-codes')).status, 403);
    assert.equal((await daan.post('/api/beveiliging/herbevestig', { wachtwoord: WACHTWOORD })).status, 200);

    // Nieuwe backup-codes: de oude vervallen, en de eigenaar krijgt een melding.
    const oud = backupCodes.get('daan@voorbeeld.nl')[0];
    const nieuw = (await daan.post('/api/beveiliging/backup-codes')).json.backupCodes;
    assert.equal(nieuw.length, 10);
    assert.match(laatsteMail('daan@voorbeeld.nl').tekst, /backup-codes zijn vernieuwd/);
    const b = bezoeker();
    const login = await b.post('/api/login', { email: 'daan@voorbeeld.nl', wachtwoord: WACHTWOORD });
    assert.equal((await b.post('/api/login/code', { ticket: login.json.ticket, code: oud })).status, 401);
    assert.equal((await b.post('/api/login/code', { ticket: login.json.ticket, code: nieuw[0] })).status, 200);

    // De enige tweede stap is niet te verwijderen.
    assert.equal((await daan.vraag('DELETE', '/api/beveiliging/totp')).status, 409);
    assert.equal((await daan.vraag('PUT', '/api/ik', { naam: '  Daan  van\tDorp ' })).json.naam, 'Daan van Dorp');
    assert.equal((await daan.vraag('PUT', '/api/ik', { naam: 'D' })).status, 400);
  });

  test('een passkey: toevoegen, ermee inloggen als tweede stap en als enige stap', async () => {
    const email = 'griffie@voorbeeld.nl';
    const griffie = await logIn(email);
    await griffie.post('/api/beveiliging/herbevestig', { wachtwoord: WACHTWOORD });
    const sleutel = maakPasskey();

    const start = await griffie.post('/api/passkeys/opties');
    assert.equal(start.json.opties.rp.id, 'toets.voorbeeld.nl');
    assert.equal(start.json.opties.user.name, email);
    // Een antwoord voor een ander adres (phishing) wordt geweigerd.
    const vals = await griffie.post('/api/passkeys', { id: start.json.id, antwoord: sleutel.registreer(start.json.opties, 'https://toets.voorbeeld.org'), naam: 'Vals' });
    assert.equal(vals.status, 400);
    const goed = await griffie.post('/api/passkeys', { id: start.json.id, antwoord: sleutel.registreer(start.json.opties), naam: 'Laptop <b>thuis</b>' });
    assert.equal(goed.status, 200, goed.tekst);
    assert.equal((await griffie.post('/api/passkeys', { id: start.json.id, antwoord: sleutel.registreer(start.json.opties), naam: 'Nog eens' })).status, 400, 'de uitdaging is verbruikt');
    const lijst = (await griffie.get('/api/passkeys')).json.passkeys;
    assert.deepEqual(lijst.map((p) => p.naam), ['Laptop bthuis/b']);
    assert.match(laatsteMail(email).tekst, /passkey aan je account toegevoegd/);

    // Dezelfde passkey twee keer registreren kan niet.
    const weer = await griffie.post('/api/passkeys/opties');
    assert.deepEqual(weer.json.opties.excludeCredentials.map((x) => x.id), [sleutel.id]);
    assert.equal((await griffie.post('/api/passkeys', { id: weer.json.id, antwoord: sleutel.registreer(weer.json.opties), naam: 'Dubbel' })).status, 409);

    // Tweede stap na het wachtwoord.
    const b = bezoeker();
    const login = await b.post('/api/login', { email, wachtwoord: WACHTWOORD });
    assert.deepEqual(login.json.kan, { code: true, passkey: true });
    assert.deepEqual(login.json.opties.allowCredentials.map((x) => x.id), [sleutel.id]);
    const vreemde = maakPasskey();
    assert.equal((await b.post('/api/login/passkey', { ticket: login.json.ticket, antwoord: vreemde.meldAan(login.json.opties) })).status, 401);
    assert.equal((await b.post('/api/login/passkey', { ticket: login.json.ticket, antwoord: sleutel.meldAan({ challenge: 'een-andere-uitdaging' }) })).status, 401);
    const binnen = await b.post('/api/login/passkey', { ticket: login.json.ticket, antwoord: sleutel.meldAan(login.json.opties) });
    assert.equal(binnen.status, 200, binnen.tekst);
    assert.equal((await b.get('/api/ik')).json.naam, 'Gerrit Griffie');

    // De passkey van Gerrit is geen tweede stap voor het account van Daan.
    const d = bezoeker();
    const loginDaan = await d.post('/api/login', { email: 'daan@voorbeeld.nl', wachtwoord: WACHTWOORD });
    assert.equal(loginDaan.json.kan.passkey, false);
    assert.equal((await d.post('/api/login/passkey', { ticket: loginDaan.json.ticket, antwoord: sleutel.meldAan({ challenge: 'x' }) })).status, 401);

    // Aanmelden met alleen de passkey: dan is verificatie van de gebruiker verplicht.
    const los = bezoeker();
    const opties = await los.get('/api/login/passkey-opties');
    assert.equal(opties.json.opties.userVerification, 'required');
    assert.equal((await los.post('/api/login/passkey', { id: opties.json.id, antwoord: sleutel.meldAan(opties.json.opties, { metVerificatie: false }) })).status, 401);
    const opties2 = await los.get('/api/login/passkey-opties');
    const direct = await los.post('/api/login/passkey', { id: opties2.json.id, antwoord: sleutel.meldAan(opties2.json.opties) });
    assert.equal(direct.status, 200, direct.tekst);
    assert.equal((await check(los, 'proefdorp', 'dorpspartij')).status, 204);
    assert.equal((await los.post('/api/login/passkey', { id: opties2.json.id, antwoord: sleutel.meldAan(opties2.json.opties) })).status, 401, 'de uitdaging is verbruikt');

    // Met een passkey erbij mag de code-app weg; daarna is de passkey de enige en blijft hij.
    assert.equal((await griffie.vraag('DELETE', '/api/beveiliging/totp')).status, 200);
    assert.deepEqual((await griffie.get('/api/ik')).json.factoren, { totp: false, passkeys: 1, backupCodes: 10 });
    assert.equal((await griffie.vraag('DELETE', `/api/passkeys/${lijst[0].id}`)).status, 409);
    // Iemand anders kan hem niet verwijderen, ook niet met het juiste id.
    const daan = await logIn('daan@voorbeeld.nl');
    await daan.post('/api/beveiliging/herbevestig', { wachtwoord: WACHTWOORD });
    assert.equal((await daan.vraag('DELETE', `/api/passkeys/${lijst[0].id}`)).status, 404, 'voor Daan bestaat deze passkey niet');
    assert.equal((await db.query('SELECT COUNT(*) n FROM passkeys'))[0].n, 1);
    // De code-app opnieuw instellen kan, en dan mag de passkey weg.
    const totp = await griffie.post('/api/beveiliging/totp-start');
    assert.equal((await griffie.post('/api/beveiliging/totp', { id: totp.json.id, code: '000000' })).status, 400);
    verseReplay();
    assert.equal((await griffie.post('/api/beveiliging/totp', { id: totp.json.id, code: totpCode(totp.json.geheim) })).status, 200);
    geheimen.set(email, totp.json.geheim);
    assert.equal((await griffie.vraag('DELETE', `/api/passkeys/${lijst[0].id}`)).status, 200);
    assert.equal((await griffie.vraag('DELETE', `/api/passkeys/${lijst[0].id}`)).status, 404);
  });

  test('een nieuw account kan ook met een passkey als eerste tweede stap beginnen', async () => {
    const beheer = await logIn('beheer@voorbeeld.nl');
    assert.equal((await nodigUit(beheer, 'proefdorp', { email: 'pien@voorbeeld.nl', naam: 'Pien Passkey', rol: 'partij_lid', partij: 'dorpspartij' })).status, 201);
    const b = bezoeker();
    await b.post('/api/toegang/wachtwoord', { token: tokenUit(linkUit(laatsteMail('pien@voorbeeld.nl'))), wachtwoord: WACHTWOORD });
    const login = await b.post('/api/login', { email: 'pien@voorbeeld.nl', wachtwoord: WACHTWOORD });
    assert.equal(login.json.stap, 'setup');
    const sleutel = maakPasskey();
    assert.equal((await b.post('/api/setup/passkey', { ticket: login.json.ticket, antwoord: {}, naam: 'x' })).status, 400, 'eerst de opties ophalen');
    const start = await b.post('/api/setup/passkey-start', { ticket: login.json.ticket });
    const klaar = await b.post('/api/setup/passkey', { ticket: login.json.ticket, antwoord: sleutel.registreer(start.json.opties), naam: 'Telefoon' });
    assert.equal(klaar.status, 200, klaar.tekst);
    assert.equal(klaar.json.backupCodes.length, 10);
    assert.deepEqual((await b.get('/api/ik')).json.factoren, { totp: false, passkeys: 1, backupCodes: 10 });
    // Het setup-ticket werkt daarna niet meer.
    assert.equal((await b.post('/api/setup/totp-start', { ticket: login.json.ticket })).status, 401);
    // Volgende keer: wachtwoord + passkey, of een backup-code.
    const weer = bezoeker();
    const login2 = await weer.post('/api/login', { email: 'pien@voorbeeld.nl', wachtwoord: WACHTWOORD });
    assert.deepEqual(login2.json.kan, { code: true, passkey: true });
    assert.equal((await weer.post('/api/login/code', { ticket: login2.json.ticket, code: klaar.json.backupCodes[3] })).status, 200);
  });

  test('een verouderd setup-ticket voegt geen tweede stap toe aan een account dat er al een heeft', async () => {
    const beheer = await logIn('beheer@voorbeeld.nl');
    await nodigUit(beheer, 'proefdorp', { email: 'tom@voorbeeld.nl', naam: 'Tom Twee', rol: 'partij_lid', partij: 'dorpspartij' });
    const token = tokenUit(linkUit(laatsteMail('tom@voorbeeld.nl')));
    const eerste = bezoeker();
    await eerste.post('/api/toegang/wachtwoord', { token, wachtwoord: WACHTWOORD });
    // Twee tabbladen met elk een setup-ticket.
    const ticketA = (await eerste.post('/api/login', { email: 'tom@voorbeeld.nl', wachtwoord: WACHTWOORD })).json.ticket;
    const tweede = bezoeker();
    const ticketB = (await tweede.post('/api/login', { email: 'tom@voorbeeld.nl', wachtwoord: WACHTWOORD })).json.ticket;
    const startB = await tweede.post('/api/setup/totp-start', { ticket: ticketB });
    const startA = await eerste.post('/api/setup/totp-start', { ticket: ticketA });
    assert.equal((await eerste.post('/api/setup/totp', { ticket: ticketA, code: totpCode(startA.json.geheim) })).status, 200);
    geheimen.set('tom@voorbeeld.nl', startA.json.geheim);
    // Het tweede ticket is nu waardeloos: het account heeft al een tweede stap.
    const laat = await tweede.post('/api/setup/totp', { ticket: ticketB, code: totpCode(startB.json.geheim) });
    assert.equal(laat.status, 409);
    assert.equal(tweede.cookie, '');
  });

  // ─── WACHTWOORD ────────────────────────────────────────────────────────────

  test('wachtwoord wijzigen: het oude is nodig, andere sessies vervallen', async () => {
    const email = 'tom@voorbeeld.nl';
    const hier = await logIn(email);
    const elders = await logIn(email);
    const nieuw = 'een geheel nieuwe wachtzin 2026';
    assert.equal((await hier.post('/api/beveiliging/wachtwoord', { huidig: 'fout wachtwoord hier', nieuw })).status, 401);
    assert.equal((await hier.post('/api/beveiliging/wachtwoord', { huidig: WACHTWOORD, nieuw: 'kort' })).status, 400);
    assert.equal((await hier.post('/api/beveiliging/wachtwoord', { huidig: WACHTWOORD, nieuw: WACHTWOORD })).status, 400);
    assert.equal((await hier.post('/api/beveiliging/wachtwoord', { huidig: WACHTWOORD, nieuw })).status, 200);
    assert.equal((await hier.get('/api/ik')).json.ingelogd, true, 'deze sessie blijft');
    assert.deepEqual((await elders.get('/api/ik')).json, { ingelogd: false }, 'de andere sessie is weg');
    assert.match(laatsteMail(email).tekst, /wachtwoord is gewijzigd/);
    assert.equal((await bezoeker().post('/api/login', { email, wachtwoord: WACHTWOORD })).status, 401);
    const terug = await logIn(email, nieuw);
    // Terugzetten, zodat de rest van de toetsen één wachtwoord kent.
    assert.equal((await terug.post('/api/beveiliging/wachtwoord', { huidig: nieuw, nieuw: WACHTWOORD })).status, 200);
  });

  test('wachtwoord vergeten: altijd hetzelfde antwoord, de tweede stap blijft nodig', async () => {
    const email = 'tom@voorbeeld.nl';
    const open = await logIn(email);
    const b = bezoeker();
    const voor = verzonden.length;
    const bestaat = await b.post('/api/wachtwoord-vergeten', { email: ' Tom@Voorbeeld.nl ' });
    const bestaatNiet = await b.post('/api/wachtwoord-vergeten', { email: 'wie-dan@voorbeeld.nl' });
    assert.equal(bestaat.status, 200);
    assert.deepEqual(bestaat.json, bestaatNiet.json);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(verzonden.length, voor + 1, 'alleen het bestaande account krijgt een mail');
    const link = linkUit(laatsteMail(email));
    assert.match(link, /\/login#reset=/);
    const token = tokenUit(link);
    assert.equal((await b.post('/api/toegang/token', { token })).json.doel, 'reset');

    const nieuw = 'na de reset een andere wachtzin';
    assert.equal((await b.post('/api/toegang/wachtwoord', { token, wachtwoord: nieuw })).status, 200);
    assert.deepEqual((await open.get('/api/ik')).json, { ingelogd: false }, 'een reset sluit alle open sessies');
    // Het nieuwe wachtwoord alleen is niet genoeg: de code blijft nodig.
    const login = await b.post('/api/login', { email, wachtwoord: nieuw });
    assert.equal(login.json.stap, 'tweede');
    assert.equal(b.cookie, '');
    verseReplay();
    assert.equal((await b.post('/api/login/code', { ticket: login.json.ticket, code: totpCode(geheimen.get(email)) })).status, 200);
    await b.post('/api/beveiliging/wachtwoord', { huidig: nieuw, nieuw: WACHTWOORD });

    // Wie zijn uitnodiging nooit aannam, krijgt geen resetmail (en dus geen wachtwoord zonder uitnodiging).
    const beheer = await logIn('beheer@voorbeeld.nl');
    await nodigUit(beheer, 'proefdorp', { email: 'wacht@voorbeeld.nl', naam: 'Wim Wacht', rol: 'partij_lid', partij: 'dorpspartij' });
    const aantal = verzonden.length;
    await b.post('/api/wachtwoord-vergeten', { email: 'wacht@voorbeeld.nl' });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(verzonden.length, aantal);

    // Een verlopen link werkt niet.
    await db.query("UPDATE toegangstokens SET verloopt = NOW() - INTERVAL 1 MINUTE WHERE doel = 'uitnodiging'");
    const verlopen = tokenUit(linkUit(laatsteMail('wacht@voorbeeld.nl')));
    assert.equal((await b.post('/api/toegang/token', { token: verlopen })).status, 404);
    assert.equal((await b.post('/api/toegang/wachtwoord', { token: verlopen, wachtwoord: WACHTWOORD })).status, 404);
    for (const raar of [undefined, '', 'kort', 'x'.repeat(500), { a: 1 }]) {
      assert.equal((await b.post('/api/toegang/token', { token: raar })).status, 404);
    }
  });

  // ─── SLOTEN EN GRENZEN IN DE TIJD ──────────────────────────────────────────

  test('na tien missers is een account een kwartier op slot, ook met het goede wachtwoord', async () => {
    const email = 'lars@voorbeeld.nl';
    const b = bezoeker();
    const ip = { 'X-Real-IP': '203.0.113.50' };
    for (let i = 0; i < 10; i++) {
      // Wisselende schrijfwijze van het adres: het telt als hetzelfde account.
      const r = await b.post('/api/login', { email: i % 2 ? email.toUpperCase() : ` ${email}`, wachtwoord: `fout wachtwoord ${i}` }, ip);
      assert.equal(r.status, 401);
    }
    assert.equal((await b.post('/api/login', { email, wachtwoord: WACHTWOORD }, ip)).status, 429);
    assert.equal((await b.post('/api/login', { email, wachtwoord: WACHTWOORD }, { 'X-Real-IP': '203.0.113.99' })).status, 429, 'ook vanaf een ander adres');
    // Een ander account vanaf een ander adres heeft daar geen last van.
    assert.equal((await b.post('/api/login', { email: 'daan@voorbeeld.nl', wachtwoord: WACHTWOORD }, { 'X-Real-IP': '203.0.113.99' })).json.stap, 'tweede');
    c.slot.gelukt({ naam: email, gebruikerId: (await db.query('SELECT id FROM gebruikers WHERE email = ?', [email]))[0].id });

    // Eén wachtwoord op veel accounts vanaf één adres: na dertig is dat adres op slot.
    const sproeier = { 'X-Real-IP': '203.0.113.77' };
    for (let i = 0; i < 30; i++) await b.post('/api/login', { email: `gok${i}@voorbeeld.nl`, wachtwoord: 'Welkom2026!' }, sproeier);
    assert.equal((await b.post('/api/login', { email: 'daan@voorbeeld.nl', wachtwoord: WACHTWOORD }, sproeier)).status, 429);

    // De tweede stap: na tien foute codes is het ticket niets meer waard.
    const login = await b.post('/api/login', { email: 'daan@voorbeeld.nl', wachtwoord: WACHTWOORD }, { 'X-Real-IP': '203.0.113.5' });
    for (let i = 0; i < 10; i++) assert.equal((await b.post('/api/login/code', { ticket: login.json.ticket, code: String(100000 + i) })).status, 401);
    verseReplay();
    assert.equal((await b.post('/api/login/code', { ticket: login.json.ticket, code: totpCode(geheimen.get('daan@voorbeeld.nl')) })).status, 429);
    c.codeTeller.wis(`2fa:${(await db.query('SELECT id FROM gebruikers WHERE email = ?', ['daan@voorbeeld.nl']))[0].id}`);

    // Herbevestigen is geen plek om het wachtwoord te raden.
    const daan = await logIn('daan@voorbeeld.nl');
    for (let i = 0; i < 10; i++) await daan.post('/api/beveiliging/herbevestig', { wachtwoord: `gok nummer ${i} hier` });
    assert.equal((await daan.post('/api/beveiliging/herbevestig', { wachtwoord: WACHTWOORD })).status, 429);
  });

  test('een sessie verloopt na zeven dagen of acht uur stilte, en uitloggen is echt uitloggen', async () => {
    const email = 'petra@voorbeeld.nl';
    const b = await logIn(email);
    const hash = sha256(b.cookie.split('=')[1]);
    assert.equal((await check(b, 'proefdorp', 'lokaal-belang')).status, 204);

    await db.query('UPDATE sessies SET laatst_actief = NOW() - INTERVAL 481 MINUTE WHERE token_hash = ?', [hash]);
    assert.deepEqual((await b.get('/api/ik')).json, { ingelogd: false }, 'acht uur stil');
    assert.equal((await check(b, 'proefdorp', 'lokaal-belang')).status, 401);
    await db.query('UPDATE sessies SET laatst_actief = NOW() - INTERVAL 470 MINUTE WHERE token_hash = ?', [hash]);
    assert.equal((await b.get('/api/ik')).json.ingelogd, true, 'net binnen de grens');
    const [na] = await db.query('SELECT TIMESTAMPDIFF(SECOND, laatst_actief, NOW()) s FROM sessies WHERE token_hash = ?', [hash]);
    assert.ok(na.s < 60, 'gebruik schuift de grens op');

    await db.query('UPDATE sessies SET verloopt = NOW() - INTERVAL 1 SECOND WHERE token_hash = ?', [hash]);
    assert.deepEqual((await b.get('/api/ik')).json, { ingelogd: false }, 'zeven dagen om');

    // Uitloggen wist de sessie op de server: het oude cookie werkt daarna niet meer.
    const c1 = await logIn(email);
    const c2 = await logIn(email);
    const oudCookie = c1.cookie;
    const uit = await c1.post('/api/logout');
    assert.match(uit.koppen.getSetCookie()[0], /^__Host-sessie=; Path=\/; Max-Age=0;/);
    c1.cookie = oudCookie;
    assert.deepEqual((await c1.get('/api/ik')).json, { ingelogd: false });
    assert.equal((await c2.get('/api/ik')).json.ingelogd, true, 'de andere sessie loopt door');
    // Overal uitloggen.
    const c3 = await logIn(email);
    assert.equal((await c3.post('/api/logout', { overal: true })).status, 200);
    assert.deepEqual((await c2.get('/api/ik')).json, { ingelogd: false });
    assert.equal((await bezoeker().post('/api/logout')).status, 200, 'uitloggen zonder sessie is geen fout');
  });

  test('de beheerder deactiveert en herstelt accounts; niet zijn eigen', async () => {
    const beheer = await logIn('beheer@voorbeeld.nl');
    const accounts = (await beheer.get('/api/beheer/gebruikers')).json.gebruikers;
    const idVan = (email) => accounts.find((a) => a.email === email).id;

    const petra = await logIn('petra@voorbeeld.nl');
    assert.equal((await beheer.vraag('PUT', `/api/beheer/gebruikers/${idVan('petra@voorbeeld.nl')}`, { actief: false })).status, 200);
    assert.deepEqual((await petra.get('/api/ik')).json, { ingelogd: false }, 'de open sessie is weg');
    assert.equal((await check(petra, 'proefdorp', 'lokaal-belang')).status, 401);
    assert.equal((await bezoeker().post('/api/login', { email: 'petra@voorbeeld.nl', wachtwoord: WACHTWOORD })).status, 401);
    assert.equal((await beheer.vraag('PUT', `/api/beheer/gebruikers/${idVan('petra@voorbeeld.nl')}`, { actief: true })).status, 200);
    await logIn('petra@voorbeeld.nl');

    assert.equal((await beheer.vraag('PUT', `/api/beheer/gebruikers/${idVan('beheer@voorbeeld.nl')}`, { actief: false })).status, 409);
    assert.equal((await beheer.post(`/api/beheer/gebruikers/${idVan('beheer@voorbeeld.nl')}/herstel`)).status, 409);
    assert.equal((await beheer.vraag('PUT', '/api/beheer/gebruikers/99999', { actief: false })).status, 404);
    assert.equal((await beheer.vraag('PUT', `/api/beheer/gebruikers/${idVan('petra@voorbeeld.nl')}`, { actief: 'nee' })).status, 400);

    // Herstel: telefoon kwijt. Wachtwoord, tweede stap en sessies weg; opnieuw beginnen met een link.
    const daan = await logIn('daan@voorbeeld.nl');
    assert.equal((await beheer.post(`/api/beheer/gebruikers/${idVan('daan@voorbeeld.nl')}/herstel`)).status, 200);
    assert.deepEqual((await daan.get('/api/ik')).json, { ingelogd: false });
    assert.equal((await bezoeker().post('/api/login', { email: 'daan@voorbeeld.nl', wachtwoord: WACHTWOORD })).status, 401);
    assert.match(laatsteMail('daan@voorbeeld.nl').onderwerp, /Uitnodiging/);
    const terug = await neemAan('daan@voorbeeld.nl');
    assert.equal((await check(terug, 'voorbeeldstad', 'dorpspartij')).status, 204, 'de toegang zelf is gebleven');

    // Hetzelfde vanaf de server, voor als de mail niet werkt.
    const link = await voerUit(db, c.config, 'herstel', ['daan@voorbeeld.nl'], () => {});
    assert.deepEqual((await terug.get('/api/ik')).json, { ingelogd: false });
    await neemAan('daan@voorbeeld.nl', link);
    const regels = [];
    await voerUit(db, c.config, 'lijst', [], (r) => regels.push(r));
    assert.ok(regels.some((r) => /daan@voorbeeld\.nl.*voorbeeldstad\/dorpspartij \(partij_lid\)/.test(r)));
    await assert.rejects(() => voerUit(db, c.config, 'link', ['niemand@voorbeeld.nl'], () => {}), /geen account/);
    await assert.rejects(() => voerUit(db, c.config, 'beheerder', ['geen adres', 'X'], () => {}), /geen e-mailadres/);
  });

  test('het logboek: aanmeldingen en beheeracties staan erin, geheimen niet', async () => {
    const beheer = await logIn('beheer@voorbeeld.nl');
    const regels = (await beheer.get('/api/beheer/audit')).json.regels;
    const acties = new Set(regels.map((r) => r.actie));
    for (const actie of ['auth.login_gelukt', 'auth.login_mislukt', 'auth.uitgelogd', 'auth.wachtwoord_ingesteld', 'auth.reset_gevraagd',
      'beveiliging.tweede_stap_ingesteld', 'beveiliging.passkey_toegevoegd', 'beveiliging.wachtwoord_gewijzigd',
      'beheer.koppeling_toegevoegd', 'beheer.koppeling_verwijderd', 'beheer.account_gedeactiveerd', 'beheer.account_hersteld']) {
      assert.ok(acties.has(actie) || regels.length === 200, `${actie} ontbreekt`);
    }
    const alles = JSON.stringify(await db.query('SELECT actie, doel, details FROM audit_log'));
    for (const geheim of [WACHTWOORD, 'fout wachtwoord', 'Welkom2026!', 'gok0@voorbeeld.nl', ...geheimen.values()]) {
      assert.ok(!alles.includes(geheim), 'het logboek bevat geen wachtwoorden, geheimen of geraden namen');
    }
    const toegevoegd = regels.find((r) => r.actie === 'beheer.koppeling_toegevoegd');
    assert.match(toegevoegd.doel, /^gebruiker:\d+$/);
    assert.ok(['voorbeeldstad', 'proefdorp'].includes(toegevoegd.gemeente));
    assert.equal(await c.audit.ruimOp(), 0, 'niets is ouder dan de bewaartermijn');
    await db.query("INSERT INTO audit_log (tijd, actie) VALUES (NOW() - INTERVAL 25 MONTH, 'oud.voorbeeld')");
    assert.equal(await c.audit.ruimOp(), 1);
  });
});
