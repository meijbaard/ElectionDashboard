// De rekenregels van de aanmelding, zonder database.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base32Encode, base32Decode, totpCode, totpStap, nieuwTotpGeheim, otpauthUrl,
  nieuweBackupCodes, normaliseerBackupCode, sha256, nieuwToken,
  wachtwoordBezwaar, hashWachtwoord, controleerWachtwoord, normaliseerEmail, nettNaam,
  ontbrekendeDbWaarden,
} from './lib.mjs';
import {
  isHerbevestigd, maakTotpReplayWacht, maakTickets, cookieNaam, cookieRegel, cookieWaarden,
  SESSIE_GELDIG,
} from './sessielib.mjs';
import { maakTeller, maakLoginslot, naamSleutel, wachtOp, ipVan } from './tempolib.mjs';
import { maakKluis } from './sleutellib.mjs';
import { leesConfig } from './app.mjs';

test('TOTP volgt de toetsvectoren van RFC 6238 (SHA-1, zes cijfers)', () => {
  // Het geheim uit de RFC is de ASCII-tekst "12345678901234567890".
  const geheim = base32Encode(Buffer.from('12345678901234567890'));
  const vectoren = [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'],
    [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']];
  for (const [seconden, code] of vectoren) assert.equal(totpCode(geheim, seconden * 1000), code);
});

test('een TOTP-code geldt in zijn eigen vak en één vak ervoor en erna', () => {
  const geheim = nieuwTotpGeheim();
  const t = 1_800_000_000_000;
  const code = totpCode(geheim, t);
  const stap = Math.floor(t / 30000);
  assert.equal(totpStap(geheim, code, t), stap);
  assert.equal(totpStap(geheim, code, t + 30_000), stap);
  assert.equal(totpStap(geheim, code, t - 30_000), stap);
  assert.equal(totpStap(geheim, code, t + 90_000), null);
  assert.equal(totpStap(geheim, `${code.slice(0, 3)} ${code.slice(3)}`, t), stap, 'een spatie in de code mag');
  for (const fout of ['', '12345', '1234567', 'abcdef', null, undefined, 123456.7]) {
    assert.equal(totpStap(geheim, fout, t), null);
  }
});

test('base32 gaat heen en terug, ook met spaties en kleine letters', () => {
  for (const tekst of ['', 'a', 'ab', 'abc', 'abcd', 'abcde', 'verkiezingen 2026']) {
    assert.equal(base32Decode(base32Encode(Buffer.from(tekst))).toString(), tekst);
  }
  assert.equal(base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI');
  assert.equal(base32Decode('mzxw 6ytb-oi==').toString(), 'foobar');
});

test('de otpauth-URL codeert het account en de uitgever', () => {
  const url = otpauthUrl('ABC234', 'iemand@voorbeeld.nl', 'Verkiezings dashboard');
  assert.match(url, /^otpauth:\/\/totp\/Verkiezings%20dashboard%3Aiemand%40voorbeeld\.nl\?secret=ABC234&issuer=Verkiezings%20dashboard&/);
});

test('backup-codes: tien unieke, zonder verwarrende tekens, en ongevoelig voor opmaak', () => {
  const codes = nieuweBackupCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const code of codes) assert.match(code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  assert.equal(normaliseerBackupCode(' abcd-efgh '), 'ABCDEFGH');
  assert.equal(normaliseerBackupCode(null), '');
});

test('tokens zijn lang en willekeurig; de hash is SHA-256', () => {
  assert.notEqual(nieuwToken(), nieuwToken());
  assert.ok(nieuwToken().length >= 43);
  assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('wachtwoordregels: lengte telt, geen e-mailadres, niet één herhaald teken', () => {
  assert.match(wachtwoordBezwaar('kort'), /minstens 12/);
  assert.match(wachtwoordBezwaar('aaaaaaaaaaaaaaaa'), /te weinig verschillende/);
  assert.match(wachtwoordBezwaar('pietjansen-is-de-beste', 'pietjansen@voorbeeld.nl'), /e-mailadres/);
  assert.match(wachtwoordBezwaar('x'.repeat(201)), /hooguit/);
  assert.equal(wachtwoordBezwaar('vier losse woorden als zin', 'iemand@voorbeeld.nl'), null);
  assert.match(wachtwoordBezwaar(undefined), /minstens/);
});

test('een wachtwoord wordt met argon2id gehasht en alleen het juiste klopt', async () => {
  const hash = await hashWachtwoord('vier losse woorden als zin');
  assert.match(hash, /^\$argon2id\$/);
  assert.equal(await controleerWachtwoord(hash, 'vier losse woorden als zin'), true);
  assert.equal(await controleerWachtwoord(hash, 'vier losse woorden als zin!'), false);
  // Geen hash, een lege hash of een hash in een andere vorm is nooit goed.
  for (const geen of [null, undefined, '', 'platte tekst', '$2a$12$abcdefghijklmnopqrstuv']) {
    assert.equal(await controleerWachtwoord(geen, 'vier losse woorden als zin'), false);
  }
  assert.equal(await controleerWachtwoord(hash, undefined), false);
});

test('e-mailadressen en namen worden genormaliseerd of geweigerd', () => {
  assert.equal(normaliseerEmail('  Iemand@Voorbeeld.NL '), 'iemand@voorbeeld.nl');
  for (const fout of ['', 'geen-adres', 'a@b', 'a b@voorbeeld.nl', 'a@voorbeeld.nl, b@voorbeeld.nl', '<a@voorbeeld.nl>', null]) {
    assert.equal(normaliseerEmail(fout), null, String(fout));
  }
  assert.equal(nettNaam('  Jan   de\tVries '), 'Jan de Vries');
  assert.equal(nettNaam('<script>x</script>'), 'scriptx/script');
  assert.equal(nettNaam('J'), null);
  assert.equal(nettNaam('x'.repeat(121)), null);
  assert.equal(nettNaam('Jan\r\nBcc: ander@voorbeeld.nl'), 'Jan Bcc: ander@voorbeeld.nl', 'geen regeleinde in een naam');
});

test('zonder databasenaam of -gebruiker is er geen standaard', () => {
  assert.deepEqual(ontbrekendeDbWaarden({}), ['DB_NAME', 'DB_USER']);
  assert.deepEqual(ontbrekendeDbWaarden({ DB_NAME: ' ', DB_USER: 'x' }), ['DB_NAME']);
  assert.deepEqual(ontbrekendeDbWaarden({ DB_NAME: 'a', DB_USER: 'b' }), []);
});

// ─── SESSIEREGELS ────────────────────────────────────────────────────────────

test('de sessie heeft een absolute grens en een grens op inactiviteit', () => {
  assert.match(SESSIE_GELDIG, /s\.verloopt > NOW\(\)/);
  assert.match(SESSIE_GELDIG, /s\.laatst_actief > NOW\(\) - INTERVAL 8 HOUR/);
});

test('herbevestiging geldt tien minuten en nooit bij twijfel', () => {
  assert.equal(isHerbevestigd(null), false);
  assert.equal(isHerbevestigd(undefined), false);
  assert.equal(isHerbevestigd(0), true);
  assert.equal(isHerbevestigd(599), true);
  assert.equal(isHerbevestigd(600), false);
  assert.equal(isHerbevestigd(-5), false, 'een herbevestiging in de toekomst telt niet');
  assert.equal(isHerbevestigd('geen getal'), false);
});

test('een TOTP-code uit een al gebruikt tijdvak wordt geweigerd', () => {
  const wacht = maakTotpReplayWacht();
  assert.equal(wacht.gebruik(1, 100), true);
  assert.equal(wacht.gebruik(1, 100), false, 'dezelfde code nog eens');
  assert.equal(wacht.gebruik(1, 99), false, 'een oudere code');
  assert.equal(wacht.gebruik(1, 101), true);
  assert.equal(wacht.gebruik(2, 100), true, 'een ander account heeft zijn eigen geheugen');
});

test('tickets gelden vijf minuten, voor één doel', () => {
  let tijd = 1000;
  let n = 0;
  const tickets = maakTickets(() => `t${++n}`, () => tijd);
  const t = tickets.nieuw('tweede', { gebruikerId: 7 });
  assert.equal(tickets.lees(t, 'tweede').gebruikerId, 7);
  assert.equal(tickets.lees(t, 'setup'), null, 'een ticket voor de tweede stap is geen setup-ticket');
  assert.equal(tickets.lees('bestaat-niet', 'tweede'), null);
  assert.equal(tickets.lees(undefined, 'tweede'), null);
  assert.equal(tickets.lees({ toString: () => t }, 'tweede'), null, 'alleen tekst is een token');
  tijd += 5 * 60_000;
  assert.equal(tickets.lees(t, 'tweede'), null, 'verlopen');
  tickets.nieuw('tweede');
  assert.equal(tickets.aantal, 1, 'verlopen tickets worden opgeruimd');
});

test('het sessiecookie: HttpOnly, SameSite=Lax, en met https het __Host-voorvoegsel', () => {
  assert.equal(cookieNaam(true), '__Host-sessie');
  assert.equal(cookieNaam(false), 'sessie');
  const veilig = cookieRegel('abc', true);
  assert.match(veilig, /^__Host-sessie=abc; Path=\/; Max-Age=604800; HttpOnly; SameSite=Lax; Secure$/);
  assert.doesNotMatch(veilig, /Domain/);
  assert.doesNotMatch(cookieRegel('abc', false), /Secure/);
  assert.deepEqual(cookieWaarden('a=1; sessie=oud; b=2; sessie=nieuw=x', 'sessie'), ['oud', 'nieuw=x']);
  assert.deepEqual(cookieWaarden('sessie=x', '__Host-sessie'), [], 'de andere naam telt niet');
  assert.deepEqual(cookieWaarden(undefined, 'sessie'), []);
});

// ─── TEMPO ───────────────────────────────────────────────────────────────────

test('een teller blokkeert op de drempel en vergeet na het venster', () => {
  let tijd = 0;
  const teller = maakTeller(1000, 3, () => tijd);
  teller.noteer('a'); teller.noteer('a');
  assert.equal(teller.geblokkeerd('a'), false);
  teller.noteer('a');
  assert.equal(teller.geblokkeerd('a'), true);
  assert.equal(teller.geblokkeerd('b'), false);
  tijd = 1001;
  assert.equal(teller.geblokkeerd('a'), false);
  teller.noteer('b');
  assert.equal(teller.aantal, 1, 'verlopen sleutels worden opgeruimd');
});

test('het loginslot telt varianten van één adres en het account samen', () => {
  const slot = maakLoginslot(maakTeller(60_000, 3), maakTeller(60_000, 5));
  assert.equal(naamSleutel('  Iemand@Voorbeeld.nl '), 'n:iemand@voorbeeld.nl');
  for (const naam of ['Iemand@voorbeeld.nl', 'iemand@VOORBEELD.nl ', 'iemand@voorbeeld.nl']) {
    slot.misser({ naam, ip: '192.0.2.1', gebruikerId: 4 });
  }
  assert.equal(slot.geblokkeerd({ naam: 'IEMAND@voorbeeld.nl', ip: '192.0.2.9' }), true);
  assert.equal(slot.geblokkeerd({ naam: 'ander@voorbeeld.nl', ip: '192.0.2.9', gebruikerId: 4 }), true, 'het account zelf is ook op slot');
  assert.equal(slot.geblokkeerd({ naam: 'ander@voorbeeld.nl', ip: '192.0.2.9' }), false);
  slot.gelukt({ naam: 'iemand@voorbeeld.nl', gebruikerId: 4 });
  assert.equal(slot.geblokkeerd({ naam: 'iemand@voorbeeld.nl', ip: '192.0.2.9', gebruikerId: 4 }), false);
  // De teller per adres blijft staan na een geslaagde login.
  slot.misser({ naam: 'x@voorbeeld.nl', ip: '192.0.2.1' });
  slot.misser({ naam: 'y@voorbeeld.nl', ip: '192.0.2.1' });
  assert.equal(slot.geblokkeerd({ naam: 'z@voorbeeld.nl', ip: '192.0.2.1' }), true);
});

test('het adres van de bezoeker komt uit de kop die nginx zet', () => {
  assert.equal(ipVan({ headers: { 'x-real-ip': '198.51.100.7' }, ip: '10.0.0.1' }), '198.51.100.7');
  assert.equal(ipVan({ headers: {}, ip: '10.0.0.1' }), '10.0.0.1');
  assert.equal(ipVan({ headers: { 'x-real-ip': ['a', 'b'] } }), '');
});

test('wachten op de database houdt op bij succes en geeft na het budget de fout door', async () => {
  let tijd = 0, pogingen = 0;
  const opties = { maxMs: 100, pauzeMs: 10, log: () => {}, nu: () => tijd, slaap: async (ms) => { tijd += ms; } };
  await wachtOp(async () => { if (++pogingen < 3) throw new Error('nog niet'); }, opties);
  assert.equal(pogingen, 3);
  await assert.rejects(() => wachtOp(async () => { throw new Error('weg'); }, opties), /weg/);
});

// ─── KLUIS EN INSTELLINGEN ───────────────────────────────────────────────────

test('de kluis versleutelt het TOTP-geheim en geeft niets terug met een ander secret', () => {
  const kluis = maakKluis('een-geheim-van-minstens-tweeendertig-tekens');
  const versleuteld = kluis.versleutel('JBSWY3DPEHPK3PXP');
  assert.notEqual(versleuteld, 'JBSWY3DPEHPK3PXP');
  assert.equal(versleuteld.split(':').length, 3);
  assert.notEqual(kluis.versleutel('JBSWY3DPEHPK3PXP'), versleuteld, 'elke keer een nieuwe iv');
  assert.equal(kluis.ontsleutel(versleuteld), 'JBSWY3DPEHPK3PXP');
  assert.equal(maakKluis('een-heel-ander-geheim-van-tweeendertig-tekens').ontsleutel(versleuteld), null);
  const [iv, tag, data] = versleuteld.split(':');
  assert.equal(kluis.ontsleutel(`${iv}:${tag}:${Buffer.from('geknoeid').toString('base64')}`), null);
  assert.equal(kluis.ontsleutel('JBSWY3DPEHPK3PXP'), null, 'een plat geheim wordt niet aangenomen');
  assert.equal(kluis.ontsleutel(null), null);
  assert.ok(data);
});

test('zonder secret, of met een te kort secret, is er geen kluis', () => {
  for (const zwak of [undefined, '', 'tekort']) {
    const kluis = maakKluis(zwak);
    assert.equal(kluis.bruikbaar, false);
    assert.throws(() => kluis.versleutel('x'), /SLEUTEL_SECRET/);
    assert.equal(kluis.ontsleutel('a:b:c'), null);
  }
});

test('de instellingen: een https-adres zonder pad, of bewust zonder veilig cookie', () => {
  const c = leesConfig({ BASE_URL: 'https://verkiezingen.voorbeeld.nl/' });
  assert.deepEqual(c, {
    basisUrl: 'https://verkiezingen.voorbeeld.nl', origin: 'https://verkiezingen.voorbeeld.nl',
    rpId: 'verkiezingen.voorbeeld.nl', cookieVeilig: true, product: 'Verkiezingsdashboard',
  });
  assert.throws(() => leesConfig({}), /BASE_URL/);
  assert.throws(() => leesConfig({ BASE_URL: 'verkiezingen.voorbeeld.nl' }), /BASE_URL/);
  assert.throws(() => leesConfig({ BASE_URL: 'https://voorbeeld.nl/pad' }), /zonder pad/);
  assert.throws(() => leesConfig({ BASE_URL: 'http://voorbeeld.nl' }), /geen https/);
  assert.throws(() => leesConfig({ BASE_URL: 'javascript:alert(1)' }), /BASE_URL/);
  const lokaal = leesConfig({ BASE_URL: 'http://localhost:8080', COOKIE_SECURE: 'false' });
  assert.equal(lokaal.cookieVeilig, false);
  assert.equal(lokaal.rpId, 'localhost');
  assert.equal(lokaal.origin, 'http://localhost:8080');
});
