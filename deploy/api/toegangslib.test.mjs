// De toegangsregels per gemeente en partij, zonder database. Alle namen zijn verzonnen.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normaliseerPad, ontleedPartijPad, magPartij, beoordeelPartijPad, beheerBereik, beheertIn,
  bezwaarTegenToekennen, magIntrekken, zichtbaarVoorBeheerder, isDeel,
} from './toegangslib.mjs';
import { partijenMetCampagnedeel, maakRegister } from './registerlib.mjs';

const admin = { id: 1, platformrol: 'admin' };
const gewoon = { id: 2, platformrol: null };
const lidA = [{ gemeente: 'voorbeeldstad', partij: 'lokaal-belang', rol: 'partij_lid' }];
const beheerderA = [{ gemeente: 'voorbeeldstad', partij: 'lokaal-belang', rol: 'partij_beheerder' }];
const beheerderAlles = [{ gemeente: 'voorbeeldstad', partij: null, rol: 'partij_beheerder' }];
const PARTIJEN = ['lokaal-belang', 'dorpspartij'];

test('een pad wordt genormaliseerd zoals de webserver het uitlevert', () => {
  assert.equal(normaliseerPad('/partij-data/a/b/kansen.json'), '/partij-data/a/b/kansen.json');
  assert.equal(normaliseerPad('/partij-data//a/./b/kansen.json'), '/partij-data/a/b/kansen.json');
  assert.equal(normaliseerPad('/partij-data/a/b/../c/kansen.json'), '/partij-data/a/c/kansen.json');
  assert.equal(normaliseerPad('/partij-data/a/%62/kansen.json?x=1'), '/partij-data/a/b/kansen.json');
  assert.equal(normaliseerPad('/partij-data/a/%2e%2e/c/kansen.json'), '/partij-data/c/kansen.json');
  assert.equal(normaliseerPad('/partij-data/a/%252e%252e/c/x.json'), '/partij-data/c/x.json', 'dubbel gecodeerd wordt ook opgelost');
  for (const fout of ['', 'partij-data/a', '/../etc/passwd', '/a/%zz', '/a\\b', '/a/%00', '/a/%0d%0ax', null, 42, `/${'a'.repeat(600)}`, '/a/%25252e']) {
    assert.equal(normaliseerPad(fout), null, String(fout));
  }
});

test('alleen /partij-data/<gemeente>/<partij>/<bestand>.json is een partijpad', () => {
  assert.deepEqual(ontleedPartijPad('/partij-data/voorbeeldstad/lokaal-belang/kansen.json'),
    { slug: 'voorbeeldstad', partij: 'lokaal-belang', bestand: 'kansen.json' });
  for (const fout of [
    '/partij-data/voorbeeldstad/kansen.json',                         // geen partij
    '/partij-data/voorbeeldstad/lokaal-belang/',                      // geen bestand
    '/partij-data/voorbeeldstad/lokaal-belang/diep/kansen.json',      // te diep
    '/partij-data/voorbeeldstad/lokaal-belang/kansen.txt',
    '/partij-data/voorbeeldstad/lokaal-belang/.verborgen.json',
    '/partij-data/Voorbeeldstad/lokaal-belang/kansen.json',           // hoofdletter
    '/partij-data/voorbeeldstad/lokaal_belang/kansen.json',
    '/partij-data/voorbeeldstad/-lokaal/kansen.json',
    '/data/voorbeeldstad/lokaal-belang/kansen.json',
    '/partij-data',
  ]) assert.equal(ontleedPartijPad(fout), null, fout);
});

test('de poort: eigen partij open, al het andere dicht', () => {
  const eigen = '/partij-data/voorbeeldstad/lokaal-belang/kansen.json';
  assert.equal(beoordeelPartijPad(eigen, gewoon, lidA), 'open');
  assert.equal(beoordeelPartijPad(eigen, admin, []), 'open');
  assert.equal(beoordeelPartijPad(eigen, gewoon, []), 'verboden', 'ingelogd zonder koppeling');
  assert.equal(beoordeelPartijPad(eigen, null, lidA), 'verboden', 'geen account');
  // Een andere partij in dezelfde gemeente, en dezelfde partijnaam in een andere gemeente.
  assert.equal(beoordeelPartijPad('/partij-data/voorbeeldstad/dorpspartij/kansen.json', gewoon, lidA), 'verboden');
  assert.equal(beoordeelPartijPad('/partij-data/proefdorp/lokaal-belang/kansen.json', gewoon, lidA), 'verboden');
  // "Alle partijen" geldt binnen de eigen gemeente, niet daarbuiten.
  assert.equal(beoordeelPartijPad('/partij-data/voorbeeldstad/dorpspartij/kansen.json', gewoon, beheerderAlles), 'open');
  assert.equal(beoordeelPartijPad('/partij-data/proefdorp/dorpspartij/kansen.json', gewoon, beheerderAlles), 'verboden');
});

test('omwegen in het pad leveren nooit het bestand van een ander op', () => {
  // Het oordeel gaat over het pad na normalisatie: dat is wat de webserver uitlevert.
  for (const pad of [
    '/partij-data/voorbeeldstad/lokaal-belang/../dorpspartij/kansen.json',
    '/partij-data/voorbeeldstad/lokaal-belang/%2e%2e/dorpspartij/kansen.json',
    '/partij-data/voorbeeldstad/lokaal-belang/..%2fdorpspartij/kansen.json',
    '/partij-data/voorbeeldstad/lokaal-belang/../../proefdorp/lokaal-belang/kansen.json',
    '/partij-data/voorbeeldstad//dorpspartij/kansen.json',
    '/partij-data/voorbeeldstad/lokaal-belang/kansen.json/../../dorpspartij/kansen.json',
  ]) assert.equal(beoordeelPartijPad(pad, gewoon, lidA), 'verboden', pad);
  // Een pad dat de poort niet begrijpt gaat ook voor de beheerder niet open.
  for (const pad of ['/partij-data/', '/partij-data/voorbeeldstad/', '/etc/passwd', '', undefined, '/partij-data/a/b/c/d.json']) {
    assert.equal(beoordeelPartijPad(pad, admin, []), 'verboden', String(pad));
  }
});

test('magPartij is dezelfde regel als in de schil', () => {
  assert.equal(magPartij(gewoon, lidA, 'voorbeeldstad', 'lokaal-belang'), true);
  assert.equal(magPartij(gewoon, lidA, 'voorbeeldstad', 'dorpspartij'), false);
  assert.equal(magPartij(gewoon, undefined, 'voorbeeldstad', 'lokaal-belang'), false);
  assert.equal(magPartij({ id: 3, platformrol: 'iets-anders' }, [], 'voorbeeldstad', 'lokaal-belang'), false);
});

test('het beheerbereik: alleen koppelingen als beheerder tellen', () => {
  assert.equal(beheerBereik(lidA).size, 0);
  assert.deepEqual([...beheerBereik(beheerderA)], [['voorbeeldstad', ['lokaal-belang']]]);
  assert.deepEqual([...beheerBereik(beheerderAlles)], [['voorbeeldstad', null]]);
  const gemengd = [...beheerderA, { gemeente: 'voorbeeldstad', partij: 'dorpspartij', rol: 'partij_beheerder' },
    { gemeente: 'proefdorp', partij: 'dorpspartij', rol: 'partij_lid' }];
  assert.deepEqual([...beheerBereik(gemengd)], [['voorbeeldstad', ['lokaal-belang', 'dorpspartij']]]);
  // "Alle partijen" wint, in welke volgorde de koppelingen ook staan.
  assert.deepEqual([...beheerBereik([...beheerderAlles, ...beheerderA])], [['voorbeeldstad', null]]);
  assert.deepEqual([...beheerBereik([...beheerderA, ...beheerderAlles])], [['voorbeeldstad', null]]);
  assert.equal(beheertIn(gewoon, beheerderA, 'voorbeeldstad'), true);
  assert.equal(beheertIn(gewoon, beheerderA, 'proefdorp'), false);
  assert.equal(beheertIn(gewoon, lidA, 'voorbeeldstad'), false);
  assert.equal(beheertIn(admin, [], 'proefdorp'), true);
});

test('een partijbeheerder nodigt alleen leden van zijn eigen partij uit', () => {
  const doel = (partij, rol, slug = 'voorbeeldstad') => ({ slug, partij, rol });
  assert.equal(bezwaarTegenToekennen(gewoon, beheerderA, doel('lokaal-belang', 'partij_lid'), PARTIJEN), null);
  assert.match(bezwaarTegenToekennen(gewoon, beheerderA, doel('dorpspartij', 'partij_lid'), PARTIJEN), /buiten/);
  assert.match(bezwaarTegenToekennen(gewoon, beheerderA, doel(null, 'partij_lid'), PARTIJEN), /buiten/, 'niet ruimer dan zijn eigen partij');
  assert.match(bezwaarTegenToekennen(gewoon, beheerderA, doel('lokaal-belang', 'partij_beheerder'), PARTIJEN), /buiten/, 'geen nieuwe beheerders');
  assert.match(bezwaarTegenToekennen(gewoon, beheerderA, doel('lokaal-belang', 'partij_lid', 'proefdorp'), PARTIJEN), /buiten/);
  assert.match(bezwaarTegenToekennen(gewoon, lidA, doel('lokaal-belang', 'partij_lid'), PARTIJEN), /buiten/, 'een lid nodigt niemand uit');
  // Wie alle partijen beheert, mag elke partij en ook "alle partijen" geven, maar geen beheerders maken.
  assert.equal(bezwaarTegenToekennen(gewoon, beheerderAlles, doel('dorpspartij', 'partij_lid'), PARTIJEN), null);
  assert.equal(bezwaarTegenToekennen(gewoon, beheerderAlles, doel(null, 'partij_lid'), PARTIJEN), null);
  assert.match(bezwaarTegenToekennen(gewoon, beheerderAlles, doel(null, 'partij_beheerder'), PARTIJEN), /buiten/);
  // De platformbeheerder mag alles wat bestaat.
  assert.equal(bezwaarTegenToekennen(admin, [], doel('dorpspartij', 'partij_beheerder'), PARTIJEN), null);
  assert.equal(bezwaarTegenToekennen(admin, [], doel(null, 'partij_beheerder', 'proefdorp'), PARTIJEN), null);
  assert.match(bezwaarTegenToekennen(admin, [], doel('bestaat-niet', 'partij_lid'), PARTIJEN), /geen campagnedeel/);
  assert.match(bezwaarTegenToekennen(admin, [], doel('dorpspartij', 'admin'), PARTIJEN), /Onbekende rol/);
  assert.match(bezwaarTegenToekennen(admin, [], doel('dorpspartij', undefined), PARTIJEN), /Onbekende rol/);
});

test('intrekken en inzien volgen hetzelfde bereik', () => {
  const k = (partij, rol) => ({ slug: 'voorbeeldstad', partij, rol });
  assert.equal(magIntrekken(gewoon, beheerderA, k('lokaal-belang', 'partij_lid')), true);
  assert.equal(magIntrekken(gewoon, beheerderA, k('lokaal-belang', 'partij_beheerder')), false, 'een medebeheerder haal je er niet af');
  assert.equal(magIntrekken(gewoon, beheerderA, k('dorpspartij', 'partij_lid')), false);
  assert.equal(magIntrekken(admin, [], k('dorpspartij', 'partij_beheerder')), true);
  assert.equal(zichtbaarVoorBeheerder(gewoon, beheerderA, 'voorbeeldstad', { partij: 'lokaal-belang' }), true);
  assert.equal(zichtbaarVoorBeheerder(gewoon, beheerderA, 'voorbeeldstad', { partij: 'dorpspartij' }), false);
  assert.equal(zichtbaarVoorBeheerder(gewoon, beheerderA, 'voorbeeldstad', { partij: null }), false, 'wie alle partijen ziet, is niet van hem');
  assert.equal(zichtbaarVoorBeheerder(gewoon, beheerderA, 'proefdorp', { partij: 'lokaal-belang' }), false);
  assert.equal(zichtbaarVoorBeheerder(gewoon, beheerderAlles, 'voorbeeldstad', { partij: null }), true);
  assert.equal(zichtbaarVoorBeheerder(gewoon, lidA, 'voorbeeldstad', { partij: 'lokaal-belang' }), false);
});

test('een slug of partij-id is kleine letters, cijfers en losse streepjes', () => {
  for (const goed of ['baarn', 'lokaal-belang', 'd66', '50plus']) assert.equal(isDeel(goed), true, goed);
  for (const fout of ['', 'Baarn', 'a--b', '-a', 'a-', 'a_b', 'a/b', '..', 'a b', null, 7, 'a'.repeat(81)]) {
    assert.equal(isDeel(fout), false, String(fout));
  }
});

// ─── HET REGISTER UIT DE OPENBARE DATA ───────────────────────────────────────

const MANIFEST = {
  verkiezingen: [{ id: 'GR2022', soort: 'GR' }, { id: 'TK2025', soort: 'TK' }, { id: 'GR2026', soort: 'GR' }],
  partijen: [
    { id: 'lokaal-belang', naam: 'Lokaal Belang', lijsten: { GR2026: { nrs: [1] } } },
    { id: 'dorpspartij', naam: 'Dorpspartij', lijsten: { GR2022: { nrs: [2] } } },                      // deed in 2026 niet mee
    { id: 'samen', naam: 'Samen', lijsten: { GR2026: { nrs: [3] } } },
    { id: 'onderdeel', naam: 'Onderdeel', lijsten: { GR2026: { nrs: [3], via: 'gezamenlijk' } } },     // geen eigen lijst
    { id: 'Fout Id', naam: 'Fout', lijsten: { GR2026: { nrs: [4] } } },
  ],
};

test('een campagnedeel is er voor partijen met een eigen lijst bij de laatste raadsverkiezing', () => {
  assert.deepEqual(partijenMetCampagnedeel(MANIFEST), [{ id: 'lokaal-belang', naam: 'Lokaal Belang' }, { id: 'samen', naam: 'Samen' }]);
  assert.deepEqual(partijenMetCampagnedeel({ verkiezingen: [{ id: 'TK2025', soort: 'TK' }], partijen: [] }), []);
  assert.deepEqual(partijenMetCampagnedeel(null), []);
});

test('het register leest de openbare data en houdt bij een leesfout de vorige stand', async () => {
  let tijd = 0;
  let index = { gemeenten: [
    { code: 'GM9001', slug: 'voorbeeldstad', naam: 'Voorbeeldstad' },
    { code: 'fout', slug: 'x', naam: 'Fout' },
    { code: 'GM9003', slug: '../weg', naam: 'Pad' },
  ] };
  let kapot = false;
  const lees = async (pad) => {
    if (kapot) throw new Error('bezig met schrijven');
    if (pad.endsWith('index.json')) return JSON.stringify(index);
    if (pad.endsWith('/gemeenten/voorbeeldstad/manifest.json')) return JSON.stringify(MANIFEST);
    throw new Error(`onbekend: ${pad}`);
  };
  const register = maakRegister('/data', { nu: () => tijd, lees });
  assert.deepEqual(await register.gemeenten(), [{ code: 'GM9001', slug: 'voorbeeldstad', naam: 'Voorbeeldstad' }]);
  assert.equal((await register.partijenVan('voorbeeldstad')).length, 2);
  assert.deepEqual(await register.partijenVan('../weg'), [], 'geen pad buiten de datamap');
  assert.deepEqual(await register.partijenVan('bestaat-niet'), []);
  kapot = true;
  tijd += 120_000;
  assert.equal((await register.gemeenten()).length, 1, 'de vorige stand blijft gelden');
  assert.equal((await register.partijenVan('voorbeeldstad')).length, 2);

  const opdrachten = [];
  kapot = false;
  tijd += 120_000;
  index = { gemeenten: [...index.gemeenten, { code: 'GM9002', slug: 'proefdorp', naam: 'Proefdorp' }] };
  assert.equal(await register.synchroniseer({ query: async (sql, waarden) => { opdrachten.push(waarden); } }), 2);
  assert.deepEqual(opdrachten, [['GM9001', 'voorbeeldstad', 'Voorbeeldstad'], ['GM9002', 'proefdorp', 'Proefdorp']]);
  await assert.rejects(() => maakRegister('/leeg', { lees: async () => { throw new Error('geen map'); } }).gemeenten(), /niet te lezen/);
});
