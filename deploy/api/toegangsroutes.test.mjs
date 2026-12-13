// De routes die toegang tonen of toekennen, rond de gezamenlijke kaart van een
// aangekondigde samenvoeging. Met de echte app en het echte register
// (testdata/), maar met een nagebootste database: zo draait dit overal, ook
// zonder MariaDB. De hele keten tegen een echte database staat in
// keten.test.mjs; deze toets bewaakt dat de routes de regels uit
// toegangslib.mjs ook werkelijk met het register aanroepen.
//
// De nagebootste database kent alleen de leesvragen die deze routes horen te
// stellen. Al het andere (elke INSERT, UPDATE of DELETE op accounts en
// koppelingen) is een fout: een toekenning die geweigerd moet worden, mag de
// database niet bereiken. Alle gemeenten, partijen en mensen zijn verzonnen.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { sha256 } from './lib.mjs';
import { maakKluis } from './sleutellib.mjs';
import { maakRegister, HOUDBAAR_MS } from './registerlib.mjs';
import { maakApp, leesConfig } from './app.mjs';

const ORIGIN = 'https://toets.voorbeeld.nl';
const GEMEENTEN = [
  { id: 1, code: 'GM9001', slug: 'voorbeeldstad', naam: 'Voorbeeldstad' },
  { id: 2, code: 'GM9002', slug: 'proefdorp', naam: 'Proefdorp' },
];
const k = (gemeente, partij, rol = 'partij_lid') => ({ gemeente, partij, rol });
// Wie er is, en waaraan gekoppeld. Het token is hier meteen het sessiecookie.
const ACCOUNTS = [
  { naam: 'Bea Beheer', platformrol: 'admin', koppelingen: [] },
  { naam: 'Anna Lokaal', koppelingen: [k('voorbeeldstad', 'lokaal-belang', 'partij_beheerder')] },
  { naam: 'Daan Dorp', koppelingen: [k('voorbeeldstad', 'dorpspartij')] },
  { naam: 'Sam Samen', koppelingen: [k('voorbeeldstad', 'samen-verder')] },
  { naam: 'Sanne Samen', koppelingen: [k('voorbeeldstad', 'samen-verder', 'partij_beheerder')] },
  { naam: 'Gerda Griffie', koppelingen: [k('voorbeeldstad', null, 'partij_beheerder')] },
  { naam: 'Bram Beide', koppelingen: [k('voorbeeldstad', 'lokaal-belang'), k('voorbeeldstad', 'dorpspartij'), k('proefdorp', 'dorpspartij')] },
  { naam: 'Petra Proef', koppelingen: [k('proefdorp', 'lokaal-belang')] },
  { naam: 'Gerrit Griffie', koppelingen: [k('proefdorp', null)] },
  { naam: 'Nico Niets', koppelingen: [] },
].map((a, i) => ({
  id: i + 1, email: `${a.naam.split(' ')[0].toLowerCase()}@voorbeeld.nl`, platformrol: null, token: `sessie-van-${i + 1}`, ...a,
}));

/** Doet zich voor als de database, voor precies de leesvragen van deze routes.
 *  De koppelingen komen terug zoals de tabel ze bewaart: '' is alle partijen. */
function maakNepDb() {
  const onverwacht = [];
  let volgnummer = 0;
  const rijen = ACCOUNTS.flatMap((a) => a.koppelingen.map((kop) => ({ id: ++volgnummer, account: a, ...kop, gemeenteRij: GEMEENTEN.find((g) => g.slug === kop.gemeente) })));
  const perNaam = (a, b) => a.localeCompare(b);
  return {
    onverwacht,
    idVan: (email, partij) => rijen.find((r) => r.account.email === email && r.partij === partij).id,
    async query(sql, waarden = []) {
      const vraag = sql.replace(/\/\*.*?\*\//gs, '').replace(/\s+/g, ' ').trim();
      if (/^SELECT g\.id, g\.email, g\.naam, g\.platformrol, .* FROM sessies s JOIN gebruikers g /.test(vraag)) {
        const a = ACCOUNTS.find((account) => sha256(account.token) === waarden[0]);
        return a ? [{ id: a.id, email: a.email, naam: a.naam, platformrol: a.platformrol, herbevestigd_sec: null }] : [];
      }
      if (/^UPDATE sessies SET laatst_actief = NOW\(\) /.test(vraag)) return { affectedRows: 0 };
      if (/^SELECT k\.id, g\.slug AS gemeente, .* FROM koppelingen k JOIN gemeenten g .* WHERE k\.gebruiker_id = \?/.test(vraag)) {
        return rijen.filter((r) => r.account.id === waarden[0])
          .sort((a, b) => perNaam(a.gemeenteRij.naam, b.gemeenteRij.naam) || perNaam(a.partij ?? '', b.partij ?? ''))
          .map((r) => ({ id: r.id, gemeente: r.gemeente, gemeenteNaam: r.gemeenteRij.naam, partij: r.partij ?? '', rol: r.rol }));
      }
      const alsMens = (r) => ({
        id: r.id, partij: r.partij ?? '', rol: r.rol, gebruikerId: r.account.id, naam: r.account.naam, email: r.account.email,
        actief: 1, laatstIngelogd: null, aangenomen: 1,
      });
      if (/^SELECT k\.id, k\.partij, k\.rol, .* FROM koppelingen k JOIN gebruikers u .* WHERE k\.gemeente_id = \? ORDER BY/.test(vraag)) {
        return rijen.filter((r) => r.gemeenteRij.id === waarden[0]).map(alsMens);
      }
      if (/^SELECT k\.id, k\.gebruiker_id AS gebruikerId, .* WHERE k\.gemeente_id = \? AND k\.id = \?$/.test(vraag)) {
        return rijen.filter((r) => r.gemeenteRij.id === waarden[0] && r.id === waarden[1]).map(alsMens);
      }
      if (vraag === 'SELECT totp_geheim, backup_codes FROM gebruikers WHERE id = ?') return [{ totp_geheim: null, backup_codes: null }];
      if (vraag === 'SELECT COUNT(*) n FROM passkeys WHERE gebruiker_id = ?') return [{ n: 0 }];
      if (vraag === 'SELECT id, code, slug, naam FROM gemeenten WHERE slug = ?') return GEMEENTEN.filter((g) => g.slug === waarden[0]);
      if (vraag === 'SELECT slug, naam FROM gemeenten ORDER BY naam') {
        return GEMEENTEN.map((g) => ({ slug: g.slug, naam: g.naam })).sort((a, b) => perNaam(a.naam, b.naam));
      }
      onverwacht.push(vraag);
      throw new Error(`onverwachte vraag aan de database: ${vraag}`);
    },
  };
}

describe('de gezamenlijke kaart in de routes (nagebootste database)', () => {
  const servers = [];
  let db, basis, gevraagd;

  /** Start de app met dit register en geeft het adres. */
  async function start(register) {
    const config = leesConfig({ BASE_URL: ORIGIN, PRODUCT_NAAM: 'Toetsdashboard' });
    const mail = { ingesteld: false, stuur: async () => { throw new Error('er hoort geen mail te gaan'); } };
    const app = maakApp({ db, mail, register, kluis: maakKluis('een-geheim-van-minstens-tweeendertig-tekens'), config, log: () => {} });
    const server = await new Promise((klaar) => { const s = app.listen(0, '127.0.0.1', () => klaar(s)); });
    servers.push(server);
    return `http://127.0.0.1:${server.address().port}`;
  }

  const account = (voornaam) => ACCOUNTS.find((a) => a.naam.startsWith(`${voornaam} `));
  async function vraag(wie, methode, pad, { body, koppen = {}, op = basis } = {}) {
    const antwoord = await fetch(op + pad, {
      method: methode,
      headers: {
        ...(wie ? { Cookie: `__Host-sessie=${account(wie).token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json', Origin: ORIGIN }),
        ...koppen,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const tekst = await antwoord.text();
    let json = null;
    try { json = JSON.parse(tekst); } catch { /* geen JSON */ }
    return { status: antwoord.status, json, tekst };
  }
  const pad = (slug, partij, bestand = 'kansen') => `/partij-data/${slug}/${partij}/${bestand}.json`;
  const check = async (wie, slug, partij, op) => (await vraag(wie, 'GET', '/api/partijcheck', { koppen: { 'X-Original-Path': pad(slug, partij) }, op })).status;
  const nodigUit = (wie, slug, partij, rol = 'partij_lid') => vraag(wie, 'POST', `/api/beheer/gemeenten/${slug}/mensen`,
    { body: { email: 'nieuw@voorbeeld.nl', naam: 'Nieuw Lid', partij, rol } });

  before(async () => {
    db = maakNepDb();
    const register = maakRegister(fileURLToPath(new URL('./testdata/data', import.meta.url)));
    // Meekijken welke gemeenten de routes bij het register opvragen.
    gevraagd = [];
    const partijenVan = register.partijenVan;
    register.partijenVan = (slug) => { gevraagd.push(slug); return partijenVan(slug); };
    basis = await start(register);
  });

  after(async () => {
    for (const server of servers) await new Promise((klaar) => server.close(klaar));
    assert.deepEqual(db.onverwacht, [], 'geen route kwam verder in de database dan lezen');
  });

  test('de poort: een onderdeel ziet de gezamenlijke kaart, niet het andere onderdeel', async () => {
    const doelen = [
      ['voorbeeldstad', 'lokaal-belang'], ['voorbeeldstad', 'dorpspartij'], ['voorbeeldstad', 'samen-verder'],
      ['voorbeeldstad', 'oud-verbond'], ['voorbeeldstad', 'bestaat-niet'],
      ['proefdorp', 'lokaal-belang'], ['proefdorp', 'dorpspartij'], ['proefdorp', 'dorp-en-belang'],
    ];
    const verwacht = [
      //          voorbeeldstad                                         proefdorp
      //          lokaal  dorps  samen-verder  oud-verbond  onbekend    lokaal  dorps  dorp-en-belang
      ['Bea',    [204,    204,   204,          204,         204,        204,    204,   204]],
      ['Anna',   [204,    403,   204,          403,         403,        403,    403,   403]],
      ['Daan',   [403,    204,   204,          403,         403,        403,    403,   403]],
      ['Sam',    [403,    403,   204,          403,         403,        403,    403,   403]],
      ['Sanne',  [403,    403,   204,          403,         403,        403,    403,   403]],
      ['Gerda',  [204,    204,   204,          204,         204,        403,    403,   403]],
      ['Bram',   [204,    204,   204,          403,         403,        403,    204,   403]],
      ['Petra',  [403,    403,   403,          403,         403,        204,    403,   403]],
      ['Gerrit', [403,    403,   403,          403,         403,        204,    204,   204]],
      ['Nico',   [403,    403,   403,          403,         403,        403,    403,   403]],
      [null,     [401,    401,   401,          401,         401,        401,    401,   401]],
    ];
    for (const [wie, statussen] of verwacht) {
      const gekregen = [];
      for (const [slug, partij] of doelen) gekregen.push(await check(wie, slug, partij));
      assert.deepEqual(gekregen, statussen, wie ?? 'zonder sessie');
      // Een combinatie zonder vooruitblik is voor de poort een onbekende
      // partij: hetzelfde antwoord, voor iedereen. (Waar de poort opengaat
      // voor wie alles mag zien, geeft nginx daarna 404: er is geen bestand.)
      assert.equal(gekregen[3], gekregen[4], `${wie}: oud-verbond als een onbekende partij`);
    }
    // Het tweede bestand van de gezamenlijke kaart volgt dezelfde regel.
    assert.equal((await vraag('Anna', 'GET', '/api/partijcheck', { koppen: { 'X-Original-Path': pad('voorbeeldstad', 'samen-verder', 'planning') } })).status, 204);
    // Omwegen: het oordeel gaat over het pad dat nginx uitlevert.
    for (const omweg of [
      '/partij-data/voorbeeldstad/samen-verder/../dorpspartij/kansen.json',
      '/partij-data/voorbeeldstad/samen-verder/%2e%2e/dorpspartij/kansen.json',
      '/partij-data/voorbeeldstad/samen-verder/../../proefdorp/dorp-en-belang/kansen.json',
      '/partij-data/voorbeeldstad/samen-verder/../oud-verbond/kansen.json',
      '/partij-data/voorbeeldstad/samen-verder/kansen.json/../../dorpspartij/kansen.json',
      '/partij-data/voorbeeldstad/samen-verder/',
      '/partij-data/voorbeeldstad/Samen-Verder/kansen.json',
    ]) {
      assert.equal((await vraag('Anna', 'GET', '/api/partijcheck', { koppen: { 'X-Original-Path': omweg } })).status, 403, omweg);
    }
  });

  test('de poort vraagt het register alleen naar een gemeente waar het account bij hoort', async () => {
    gevraagd.length = 0;
    assert.equal(await check('Anna', 'verzonnen-gemeente', 'samen-verder'), 403);
    assert.equal(await check('Anna', 'proefdorp', 'dorp-en-belang'), 403);
    assert.equal(await check('Nico', 'voorbeeldstad', 'samen-verder'), 403);
    assert.equal(await check('Bea', 'voorbeeldstad', 'samen-verder'), 204);
    assert.deepEqual(gevraagd, [], 'een zelfbedacht pad laat de api geen manifest zoeken');
    assert.equal(await check('Anna', 'voorbeeldstad', 'samen-verder'), 204);
    assert.deepEqual(gevraagd, ['voorbeeldstad']);
  });

  test('/api/ik meldt de gezamenlijke kaart erbij, en precies wat de poort opent', async () => {
    const ik = async (wie) => (await vraag(wie, 'GET', '/api/ik')).json;
    const stad = { gemeente: 'voorbeeldstad', gemeenteNaam: 'Voorbeeldstad' };
    const dorp = { gemeente: 'proefdorp', gemeenteNaam: 'Proefdorp' };
    const samen = (via) => ({ ...stad, partij: 'samen-verder', partijNaam: 'Samen Verder', rol: 'partij_lid', viaOnderdelen: via });

    const anna = await ik('Anna');
    assert.deepEqual(anna.toegang, [
      { ...stad, partij: 'lokaal-belang', partijNaam: 'Lokaal Belang', rol: 'partij_beheerder' },
      samen(['lokaal-belang']),
    ], 'de kaart die meekomt is alleen kijken, ook voor een beheerder');
    assert.equal(anna.beheert, true);
    assert.equal(anna.beheerder, false);

    const daan = await ik('Daan');
    assert.deepEqual(daan.toegang, [{ ...stad, partij: 'dorpspartij', partijNaam: 'Dorpspartij', rol: 'partij_lid' }, samen(['dorpspartij'])]);
    assert.equal(daan.beheert, false, 'een gezamenlijke kaart die meekomt, maakt niemand beheerder');

    // Zelf aan de combinatie gekoppeld: één regel, zonder de onderdelen.
    assert.deepEqual((await ik('Sam')).toegang, [{ ...stad, partij: 'samen-verder', partijNaam: 'Samen Verder', rol: 'partij_lid' }]);
    assert.deepEqual((await ik('Sanne')).toegang, [{ ...stad, partij: 'samen-verder', partijNaam: 'Samen Verder', rol: 'partij_beheerder' }]);
    // Alle partijen: er komt niets bij, de schil leest dat al uit de lege partij.
    assert.deepEqual((await ik('Gerda')).toegang, [{ ...stad, partij: null, partijNaam: null, rol: 'partij_beheerder' }]);
    // Twee onderdelen en een tweede gemeente: de gezamenlijke kaart één keer,
    // bij de gemeente waar hij hoort; in Proefdorp is niets aangekondigd.
    assert.deepEqual((await ik('Bram')).toegang, [
      { ...dorp, partij: 'dorpspartij', partijNaam: 'Dorpspartij', rol: 'partij_lid' },
      { ...stad, partij: 'dorpspartij', partijNaam: 'Dorpspartij', rol: 'partij_lid' },
      { ...stad, partij: 'lokaal-belang', partijNaam: 'Lokaal Belang', rol: 'partij_lid' },
      samen(['lokaal-belang', 'dorpspartij']),
    ]);
    assert.deepEqual((await ik('Petra')).toegang, [{ ...dorp, partij: 'lokaal-belang', partijNaam: 'Lokaal Belang', rol: 'partij_lid' }]);
    assert.deepEqual((await ik('Nico')).toegang, []);
    const bea = await ik('Bea');
    assert.deepEqual(bea.toegang, []);
    assert.equal(bea.beheerder, true);

    // Elke regel met een partij gaat bij de poort open, en wat er niet staat
    // (en niet onder "alle partijen" valt) blijft dicht.
    const alles = [['voorbeeldstad', ['lokaal-belang', 'dorpspartij', 'samen-verder', 'oud-verbond']], ['proefdorp', ['lokaal-belang', 'dorpspartij', 'dorp-en-belang']]];
    for (const a of ACCOUNTS.filter((x) => x.platformrol !== 'admin')) {
      const voornaam = a.naam.split(' ')[0];
      const { toegang } = await ik(voornaam);
      for (const [slug, partijen] of alles) {
        const hier = toegang.filter((t) => t.gemeente === slug);
        for (const partij of partijen) {
          const gemeld = hier.some((t) => t.partij === null || t.partij === partij);
          assert.equal(await check(voornaam, slug, partij), gemeld ? 204 : 403, `${voornaam}: ${slug}/${partij}`);
        }
      }
    }
  });

  test('wie een onderdeel beheert, laat niemand toe bij de combinatie of het andere onderdeel', async () => {
    // Mail is hier niet ingesteld. Een toekenning die mag, strandt daar dus
    // op 503, nog voor er iets is weggeschreven; een die niet mag, krijgt 403.
    const MAG = 503;
    const gevallen = [
      ['Anna', 'voorbeeldstad', 'lokaal-belang', 'partij_lid', MAG],
      ['Anna', 'voorbeeldstad', 'samen-verder', 'partij_lid', /buiten/],
      ['Anna', 'voorbeeldstad', 'samen-verder', 'partij_beheerder', /buiten/],
      ['Anna', 'voorbeeldstad', 'dorpspartij', 'partij_lid', /buiten/],
      ['Anna', 'voorbeeldstad', 'oud-verbond', 'partij_lid', /geen campagnedeel/],
      // Leden, ook van de combinatie zelf, beheren niets.
      ['Daan', 'voorbeeldstad', 'samen-verder', 'partij_lid', /beheert geen toegang/],
      ['Sam', 'voorbeeldstad', 'samen-verder', 'partij_lid', /beheert geen toegang/],
      // Rechtstreeks aan de combinatie: de platformbeheerder, wie alle
      // partijen beheert, en wie als beheerder van de combinatie is aangewezen.
      ['Bea', 'voorbeeldstad', 'samen-verder', 'partij_lid', MAG],
      ['Bea', 'voorbeeldstad', 'samen-verder', 'partij_beheerder', MAG],
      ['Gerda', 'voorbeeldstad', 'samen-verder', 'partij_lid', MAG],
      ['Gerda', 'voorbeeldstad', 'samen-verder', 'partij_beheerder', /buiten/],
      ['Sanne', 'voorbeeldstad', 'samen-verder', 'partij_lid', MAG],
      ['Sanne', 'voorbeeldstad', 'lokaal-belang', 'partij_lid', /buiten/],
      ['Sanne', 'voorbeeldstad', 'dorpspartij', 'partij_lid', /buiten/],
      // Een combinatie zonder vooruitblik heeft geen campagnedeel, voor niemand.
      ['Bea', 'voorbeeldstad', 'oud-verbond', 'partij_lid', /geen campagnedeel/],
      ['Bea', 'proefdorp', 'dorp-en-belang', 'partij_lid', /geen campagnedeel/],
      ['Gerda', 'voorbeeldstad', 'oud-verbond', 'partij_lid', /geen campagnedeel/],
    ];
    for (const [wie, slug, partij, rol, verwacht] of gevallen) {
      const r = await nodigUit(wie, slug, partij, rol);
      const wat = `${wie} → ${slug}/${partij} (${rol}): ${r.status} ${r.tekst}`;
      if (verwacht === MAG) {
        assert.equal(r.status, 503, wat);
        assert.match(r.json.fout, /Mail is niet ingesteld/, wat);
      } else {
        assert.equal(r.status, 403, wat);
        assert.match(r.json.fout, verwacht, wat);
      }
    }
  });

  test('het beheer toont en raakt alleen de koppelingen van de eigen partij', async () => {
    // Waar mag ik uitnodigen: het onderdeel, niet de combinatie.
    const bereik = (await vraag('Anna', 'GET', '/api/beheer/bereik')).json;
    assert.deepEqual(bereik.gemeenten, [{ slug: 'voorbeeldstad', naam: 'Voorbeeldstad', allePartijen: false, partijen: [{ id: 'lokaal-belang', naam: 'Lokaal Belang' }] }]);
    const samen = { id: 'samen-verder', naam: 'Samen Verder', onderdelen: ['lokaal-belang', 'dorpspartij'], vooruitblik: true };
    assert.deepEqual((await vraag('Sanne', 'GET', '/api/beheer/bereik')).json.gemeenten[0].partijen, [samen]);
    // De platformbeheerder kiest uit alle partijen met een campagnedeel; de
    // combinaties zonder vooruitblik staan er niet bij.
    const alles = (await vraag('Bea', 'GET', '/api/beheer/bereik')).json.gemeenten;
    assert.deepEqual(alles.map((g) => [g.slug, g.partijen.map((p) => p.id)]),
      [['proefdorp', ['lokaal-belang', 'dorpspartij']], ['voorbeeldstad', ['lokaal-belang', 'dorpspartij', 'samen-verder']]]);
    assert.deepEqual(alles[1].partijen[2], samen);
    assert.deepEqual((await vraag('Daan', 'GET', '/api/beheer/bereik')).json.gemeenten, []);

    // Wie er aan de combinatie of het andere onderdeel is gekoppeld, ziet de
    // beheerder van een onderdeel niet, en hij trekt daar niets in.
    const lijst = (await vraag('Anna', 'GET', '/api/beheer/gemeenten/voorbeeldstad/mensen')).json.mensen;
    assert.deepEqual(lijst.map((m) => [m.email, m.partij]).sort(), [['anna@voorbeeld.nl', 'lokaal-belang'], ['bram@voorbeeld.nl', 'lokaal-belang']]);
    for (const [email, partij] of [['sam@voorbeeld.nl', 'samen-verder'], ['sanne@voorbeeld.nl', 'samen-verder'], ['daan@voorbeeld.nl', 'dorpspartij'], ['bram@voorbeeld.nl', 'dorpspartij']]) {
      const r = await vraag('Anna', 'DELETE', `/api/beheer/gemeenten/voorbeeldstad/mensen/${db.idVan(email, partij)}`);
      assert.equal(r.status, 404, `${email} bij ${partij}`);
    }
    // En andersom: de beheerder van de combinatie ziet de leden van de onderdelen niet.
    const vanSamen = (await vraag('Sanne', 'GET', '/api/beheer/gemeenten/voorbeeldstad/mensen')).json.mensen;
    assert.deepEqual(vanSamen.map((m) => m.email).sort(), ['sam@voorbeeld.nl', 'sanne@voorbeeld.nl']);
    assert.equal((await vraag('Sanne', 'DELETE', `/api/beheer/gemeenten/voorbeeldstad/mensen/${db.idVan('bram@voorbeeld.nl', 'lokaal-belang')}`)).status, 404);
  });

  test('dicht tenzij: zonder leesbare data volgt er niets uit een koppeling aan een onderdeel', async () => {
    const stil = console.error;
    console.error = () => {};            // het register meldt elke leesfout; hier is dat de bedoeling
    try {
      const leeg = await start(maakRegister('/deze/map/bestaat/niet'));
      assert.equal(await check('Anna', 'voorbeeldstad', 'lokaal-belang', leeg), 204, 'de eigen kaart hangt niet van het register af');
      assert.equal(await check('Anna', 'voorbeeldstad', 'samen-verder', leeg), 403);
      assert.equal(await check('Sam', 'voorbeeldstad', 'samen-verder', leeg), 204, 'een eigen koppeling aan de combinatie ook niet');
      assert.equal(await check('Sam', 'voorbeeldstad', 'lokaal-belang', leeg), 403);
      const ik = (await vraag('Anna', 'GET', '/api/ik', { op: leeg })).json;
      assert.deepEqual(ik.toegang, [{ gemeente: 'voorbeeldstad', gemeenteNaam: 'Voorbeeldstad', partij: 'lokaal-belang', partijNaam: null, rol: 'partij_beheerder' }]);
      // Zonder register is er ook niemand uit te nodigen, bij welke partij dan ook.
      const r = await vraag('Bea', 'POST', '/api/beheer/gemeenten/voorbeeldstad/mensen',
        { body: { email: 'nieuw@voorbeeld.nl', naam: 'Nieuw Lid', partij: 'samen-verder', rol: 'partij_lid' }, op: leeg });
      assert.equal(r.status, 403);
      assert.match(r.json.fout, /geen campagnedeel/);
    } finally {
      console.error = stil;
    }
  });

  test('data die onleesbaar blijft: na tien minuten is de gezamenlijke kaart dicht, tot ze weer te lezen is', async () => {
    // Het echte register op de echte toetsgegevens, met een eigen klok en een
    // leesfunctie die kan uitvallen (de map is weg, het volume is niet gekoppeld).
    let tijd = 0;
    let stuk = false;
    const lees = async (...args) => { if (stuk) throw new Error('niet te lezen'); return readFile(...args); };
    const stil = console.error;
    console.error = () => {};            // het register meldt elke leesfout; hier is dat de bedoeling
    try {
      const op = await start(maakRegister(fileURLToPath(new URL('./testdata/data', import.meta.url)), { nu: () => tijd, lees }));
      const meekomend = async (wie) => (await vraag(wie, 'GET', '/api/ik', { op })).json.toegang.filter((t) => t.viaOnderdelen).map((t) => t.partij);
      assert.equal(await check('Anna', 'voorbeeldstad', 'samen-verder', op), 204);
      assert.deepEqual(await meekomend('Anna'), ['samen-verder']);

      stuk = true;
      tijd = HOUDBAAR_MS;
      assert.equal(await check('Anna', 'voorbeeldstad', 'samen-verder', op), 204, 'tot en met tien minuten geldt de laatste stand');
      assert.deepEqual(await meekomend('Anna'), ['samen-verder']);

      tijd = HOUDBAAR_MS + 1;
      assert.equal(await check('Anna', 'voorbeeldstad', 'samen-verder', op), 403, 'daarna niet meer');
      assert.equal(await check('Daan', 'voorbeeldstad', 'samen-verder', op), 403);
      assert.deepEqual(await meekomend('Anna'), []);
      // Wat aan de koppeling zelf hangt, blijft: de eigen kaart, en de combinatie voor wie eraan gekoppeld is.
      assert.equal(await check('Anna', 'voorbeeldstad', 'lokaal-belang', op), 204);
      assert.equal(await check('Sam', 'voorbeeldstad', 'samen-verder', op), 204);
      // Niemand toe te kennen bij een partij, ook niet door de platformbeheerder.
      const r = await vraag('Bea', 'POST', '/api/beheer/gemeenten/voorbeeldstad/mensen',
        { body: { email: 'nieuw@voorbeeld.nl', naam: 'Nieuw Lid', partij: 'lokaal-belang', rol: 'partij_lid' }, op });
      assert.equal(r.status, 403);
      assert.match(r.json.fout, /geen campagnedeel/);

      stuk = false;
      tijd += 60_000;
      assert.equal(await check('Anna', 'voorbeeldstad', 'samen-verder', op), 204, 'weer leesbaar: weer open');
      assert.deepEqual(db.onverwacht, [], 'er is niets naar de database geschreven');
    } finally {
      console.error = stil;
    }
  });
});
