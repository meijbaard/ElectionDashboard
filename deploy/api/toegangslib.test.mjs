// De toegangsregels per gemeente en partij, zonder database. Alle namen zijn verzonnen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  normaliseerPad, ontleedPartijPad, magPartij, meekomendeKaarten, beoordeelPartijPad, beheerBereik, beheertIn,
  bezwaarTegenToekennen, magIntrekken, zichtbaarVoorBeheerder, isDeel,
} from './toegangslib.mjs';
import { partijenMetCampagnedeel, heeftCampagnedeel, maakRegister, HOUDBAAR_MS } from './registerlib.mjs';

const admin = { id: 1, platformrol: 'admin' };
const gewoon = { id: 2, platformrol: null };
const lidA = [{ gemeente: 'voorbeeldstad', partij: 'lokaal-belang', rol: 'partij_lid' }];
const beheerderA = [{ gemeente: 'voorbeeldstad', partij: 'lokaal-belang', rol: 'partij_beheerder' }];
const beheerderAlles = [{ gemeente: 'voorbeeldstad', partij: null, rol: 'partij_beheerder' }];
const PARTIJEN = ['lokaal-belang', 'dorpspartij'];

// Een aangekondigde samenvoeging: Lokaal Belang en de Dorpspartij gaan samen
// verder. Zo geeft het register de partijen van de gemeente door.
const lidB = [{ gemeente: 'voorbeeldstad', partij: 'dorpspartij', rol: 'partij_lid' }];
const lidSamen = [{ gemeente: 'voorbeeldstad', partij: 'samen-verder', rol: 'partij_lid' }];
const beheerderSamen = [{ gemeente: 'voorbeeldstad', partij: 'samen-verder', rol: 'partij_beheerder' }];
const REGISTER = [
  { id: 'lokaal-belang', naam: 'Lokaal Belang' },
  { id: 'dorpspartij', naam: 'Dorpspartij' },
  { id: 'samen-verder', naam: 'Samen Verder', onderdelen: ['lokaal-belang', 'dorpspartij'], vooruitblik: true },
];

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

test('een onderdeel ziet de gezamenlijke kaart, en verder niets', () => {
  const mag = (koppelingen, partij, partijen = REGISTER, slug = 'voorbeeldstad') => magPartij(gewoon, koppelingen, slug, partij, partijen);
  // Lid van onderdeel A: de eigen kaart en de gezamenlijke, niet die van B.
  assert.equal(mag(lidA, 'lokaal-belang'), true);
  assert.equal(mag(lidA, 'samen-verder'), true);
  assert.equal(mag(lidA, 'dorpspartij'), false);
  assert.equal(mag(lidB, 'samen-verder'), true);
  assert.equal(mag(lidB, 'lokaal-belang'), false);
  // Lid van alleen de combinatie: de gezamenlijke kaart, niet die van de onderdelen.
  assert.equal(mag(lidSamen, 'samen-verder'), true);
  assert.equal(mag(lidSamen, 'lokaal-belang'), false);
  assert.equal(mag(lidSamen, 'dorpspartij'), false);
  // Alle partijen en de platformbeheerder zagen alles al.
  assert.equal(mag(beheerderAlles, 'samen-verder'), true);
  assert.equal(magPartij(admin, [], 'voorbeeldstad', 'samen-verder', REGISTER), true);
  assert.equal(magPartij(null, lidA, 'voorbeeldstad', 'samen-verder', REGISTER), false, 'geen account');

  // De gemeente van de koppeling telt: dezelfde partij elders geeft hier niets.
  const elders = [{ gemeente: 'proefdorp', partij: 'lokaal-belang', rol: 'partij_lid' }];
  assert.equal(mag(elders, 'samen-verder'), false);
  assert.equal(mag(lidA, 'samen-verder', REGISTER, 'proefdorp'), false);

  // Dicht tenzij: zonder de partijen van de gemeente (het register kon ze
  // niet lezen) volgt er niets uit een koppeling aan een onderdeel.
  for (const leeg of [undefined, null, []]) {
    assert.equal(magPartij(gewoon, lidA, 'voorbeeldstad', 'samen-verder', leeg), false, String(leeg));
    assert.equal(magPartij(gewoon, lidA, 'voorbeeldstad', 'lokaal-belang', leeg), true, 'de eigen kaart hangt niet van het register af');
    assert.equal(magPartij(gewoon, lidSamen, 'voorbeeldstad', 'samen-verder', leeg), true);
  }
  assert.equal(magPartij(gewoon, lidA, 'voorbeeldstad', 'samen-verder'), false, 'een aanroep zonder register');
  // Een kaart die niet in het register staat, heeft geen campagnedeel: dicht.
  assert.equal(mag(lidA, 'bestaat-niet'), false);

  // Alleen een aangekondigde samenvoeging: een combinatie zonder vooruitblik,
  // of met iets wat er alleen op lijkt, geeft de onderdelen niets.
  for (const [wat, vooruitblik] of [['ontbreekt', undefined], ['false', false], ['tekst', 'true'], ['getal', 1], ['lijst', [true]]]) {
    const register = [...REGISTER.slice(0, 2), { id: 'samen-verder', naam: 'Samen Verder', onderdelen: ['lokaal-belang', 'dorpspartij'], vooruitblik }];
    assert.equal(mag(lidA, 'samen-verder', register), false, wat);
    assert.equal(mag(lidSamen, 'samen-verder', register), true, 'een eigen koppeling blijft gelden');
  }
  for (const onderdelen of [undefined, null, 'lokaal-belang', [], ['dorpspartij'], [['lokaal-belang']]]) {
    const register = [{ id: 'samen-verder', naam: 'Samen Verder', onderdelen, vooruitblik: true }];
    assert.equal(mag(lidA, 'samen-verder', register), false, JSON.stringify(onderdelen));
  }
  // Eén stap, niet verder: wie een onderdeel van een onderdeel is, ziet de
  // buitenste combinatie niet.
  const gestapeld = [...REGISTER, { id: 'groot-verbond', naam: 'Groot Verbond', onderdelen: ['samen-verder', 'oude-partij'], vooruitblik: true }];
  assert.equal(mag(lidA, 'groot-verbond', gestapeld), false);
  assert.equal(mag(lidSamen, 'groot-verbond', gestapeld), true);
  assert.equal(mag(lidSamen, 'lokaal-belang', gestapeld), false);

  // De poort komt op hetzelfde uit, ook langs een omweg in het pad.
  const pad = (partij) => `/partij-data/voorbeeldstad/${partij}/kansen.json`;
  assert.equal(beoordeelPartijPad(pad('samen-verder'), gewoon, lidA, REGISTER), 'open');
  assert.equal(beoordeelPartijPad(pad('dorpspartij'), gewoon, lidA, REGISTER), 'verboden');
  assert.equal(beoordeelPartijPad(pad('samen-verder'), gewoon, lidA), 'verboden', 'zonder register');
  assert.equal(beoordeelPartijPad(pad('lokaal-belang'), gewoon, lidSamen, REGISTER), 'verboden');
  assert.equal(beoordeelPartijPad('/partij-data/voorbeeldstad/samen-verder/../dorpspartij/kansen.json', gewoon, lidA, REGISTER), 'verboden');
  assert.equal(beoordeelPartijPad('/partij-data/voorbeeldstad/dorpspartij/../samen-verder/kansen.json', gewoon, lidA, REGISTER), 'open',
    'het oordeel gaat over het pad dat de webserver uitlevert');
  assert.equal(beoordeelPartijPad('/partij-data/proefdorp/samen-verder/kansen.json', gewoon, lidA, REGISTER), 'verboden');
});

// Een geneste samenvoeging. Roos en Eik is zelf een gezamenlijke lijst met een
// eigen campagnedeel, en gaat met Lokaal Belang verder als Drie Samen. Het
// manifest noemt bij Drie Samen alleen de losse partijen: de pijplijn vlakt
// 'roos-eik' uit tot 'roos' en 'eik'.
const GENEST = [
  { id: 'roos', naam: 'Roos' },
  { id: 'eik', naam: 'Eik' },
  { id: 'roos-eik', naam: 'Roos en Eik', onderdelen: ['roos', 'eik'] },
  { id: 'lokaal-belang', naam: 'Lokaal Belang' },
  { id: 'dorpspartij', naam: 'Dorpspartij' },
  { id: 'drie-samen', naam: 'Drie Samen', onderdelen: ['roos', 'eik', 'lokaal-belang'], vooruitblik: true },
];
const lidVan = (partij, gemeente = 'voorbeeldstad') => [{ gemeente, partij, rol: 'partij_lid' }];

test('een gezamenlijke lijst die in een samenvoeging opgaat, ziet de kaart van die samenvoeging', () => {
  const mag = (koppelingen, partij, partijen = GENEST, slug = 'voorbeeldstad') => magPartij(gewoon, koppelingen, slug, partij, partijen);
  // Dit ging mis: een lid van Lokaal Belang kreeg de kaart, een lid van Roos en Eik niet.
  assert.equal(mag(lidVan('roos-eik'), 'drie-samen'), true);
  assert.equal(mag(lidVan('lokaal-belang'), 'drie-samen'), true);
  assert.equal(mag(lidVan('roos'), 'drie-samen'), true);
  assert.equal(beoordeelPartijPad('/partij-data/voorbeeldstad/drie-samen/kansen.json', gewoon, lidVan('roos-eik'), GENEST), 'open');

  // Het opent verder niets: niet de onderdelen van de eigen lijst, niet het
  // andere onderdeel van de samenvoeging, niet een partij erbuiten.
  for (const partij of ['roos', 'eik', 'lokaal-belang', 'dorpspartij', 'bestaat-niet']) {
    assert.equal(mag(lidVan('roos-eik'), partij), false, partij);
  }
  // Niet terug: de samenvoeging opent de gezamenlijke lijst niet, en een
  // onderdeel van die lijst ook niet (Roos en Eik is geen vooruitblik).
  assert.equal(mag(lidVan('drie-samen'), 'roos-eik'), false);
  assert.equal(mag(lidVan('roos'), 'roos-eik'), false);
  assert.equal(mag(lidVan('lokaal-belang'), 'roos-eik'), false);
  // Ook niet terug als de gezamenlijke lijst zelf een vooruitblik is: de
  // onderdelen van Drie Samen vallen er niet allemaal binnen.
  const beideVooruit = GENEST.map((p) => (p.id === 'roos-eik' ? { ...p, vooruitblik: true } : p));
  assert.equal(mag(lidVan('drie-samen'), 'roos-eik', beideVooruit), false);
  assert.equal(mag(lidVan('roos'), 'roos-eik', beideVooruit), true, 'de gewone regel: een onderdeel ziet haar combinatie');

  // Niet naar een andere gemeente, en niet met een koppeling uit een andere gemeente.
  assert.equal(mag(lidVan('roos-eik'), 'drie-samen', GENEST, 'proefdorp'), false);
  assert.equal(mag(lidVan('roos-eik', 'proefdorp'), 'drie-samen'), false);
  assert.equal(beoordeelPartijPad('/partij-data/proefdorp/drie-samen/kansen.json', gewoon, lidVan('roos-eik'), GENEST), 'verboden');

  // Alleen bij een aangekondigde samenvoeging.
  for (const vooruitblik of [undefined, false, 'true', 1]) {
    const register = GENEST.map((p) => (p.id === 'drie-samen' ? { ...p, vooruitblik } : p));
    assert.equal(mag(lidVan('roos-eik'), 'drie-samen', register), false, String(vooruitblik));
    assert.equal(mag(lidVan('drie-samen'), 'drie-samen', register), true, 'een eigen koppeling blijft gelden');
  }

  // Alle onderdelen, niet één: een lijst die maar half in de samenvoeging
  // opgaat, hoort er niet bij.
  const half = GENEST.map((p) => (p.id === 'roos-eik' ? { ...p, onderdelen: ['roos', 'dorpspartij'] } : p));
  assert.equal(mag(lidVan('roos-eik'), 'drie-samen', half), false);
  // Zonder onderdelen (of met iets wat er alleen op lijkt) is er niets wat
  // erbinnen kan vallen; een lege lijst is geen 'alle onderdelen'.
  for (const onderdelen of [undefined, null, [], 'roos', { 0: 'roos' }]) {
    const register = GENEST.map((p) => (p.id === 'roos-eik' ? { ...p, onderdelen } : p));
    assert.equal(mag(lidVan('roos-eik'), 'drie-samen', register), false, JSON.stringify(onderdelen));
    assert.equal(mag(lidVan('dorpspartij'), 'drie-samen', register), false);
  }
  // Staat de eigen lijst niet in het register (geen campagnedeel, of het
  // manifest was niet te lezen), dan is niet bekend wat haar onderdelen zijn.
  assert.equal(mag(lidVan('roos-eik'), 'drie-samen', GENEST.filter((p) => p.id !== 'roos-eik')), false);
  for (const leeg of [undefined, null, []]) assert.equal(magPartij(gewoon, lidVan('roos-eik'), 'voorbeeldstad', 'drie-samen', leeg), false, String(leeg));

  // Wat /api/ik meldt: de eigen lijst als reden, en bij meer koppelingen in
  // de volgorde van de samenvoeging (de lijst achter haar eerste onderdeel).
  assert.deepEqual(meekomendeKaarten(lidVan('roos-eik'), 'voorbeeldstad', GENEST),
    [{ partij: 'drie-samen', naam: 'Drie Samen', via: ['roos-eik'] }]);
  assert.deepEqual(meekomendeKaarten([...lidVan('lokaal-belang'), ...lidVan('roos-eik'), ...lidVan('roos')], 'voorbeeldstad', GENEST),
    [{ partij: 'drie-samen', naam: 'Drie Samen', via: ['roos', 'roos-eik', 'lokaal-belang'] }]);
  assert.deepEqual(meekomendeKaarten(lidVan('drie-samen'), 'voorbeeldstad', GENEST), [], 'van de samenvoeging komt niets mee');
  assert.deepEqual(meekomendeKaarten(lidVan('roos-eik'), 'proefdorp', GENEST), []);

  // Het beheer volgt de koppeling zelf: wie Roos en Eik beheert, ziet de
  // gezamenlijke kaart maar laat er niemand toe.
  const beheerder = [{ gemeente: 'voorbeeldstad', partij: 'roos-eik', rol: 'partij_beheerder' }];
  assert.equal(mag(beheerder, 'drie-samen'), true);
  const ids = GENEST.map((p) => p.id);
  assert.equal(bezwaarTegenToekennen(gewoon, beheerder, { slug: 'voorbeeldstad', partij: 'roos-eik', rol: 'partij_lid' }, ids), null);
  assert.match(bezwaarTegenToekennen(gewoon, beheerder, { slug: 'voorbeeldstad', partij: 'drie-samen', rol: 'partij_lid' }, ids), /buiten wat je mag beheren/);
  assert.equal(magIntrekken(gewoon, beheerder, { slug: 'voorbeeldstad', partij: 'drie-samen', rol: 'partij_lid' }), false);
  assert.equal(zichtbaarVoorBeheerder(gewoon, beheerder, 'voorbeeldstad', { partij: 'drie-samen' }), false);
});

test('wat /api/ik als gezamenlijke kaart meldt, is precies wat de poort opent', () => {
  assert.deepEqual(meekomendeKaarten(lidA, 'voorbeeldstad', REGISTER), [{ partij: 'samen-verder', naam: 'Samen Verder', via: ['lokaal-belang'] }]);
  assert.deepEqual(meekomendeKaarten([...lidA, ...lidB], 'voorbeeldstad', REGISTER),
    [{ partij: 'samen-verder', naam: 'Samen Verder', via: ['lokaal-belang', 'dorpspartij'] }], 'één regel, ook via twee onderdelen');
  assert.deepEqual(meekomendeKaarten([...lidB, ...lidA, ...lidB], 'voorbeeldstad', REGISTER)[0].via, ['lokaal-belang', 'dorpspartij'],
    'in de volgorde van de combinatie, elk onderdeel één keer');
  assert.deepEqual(meekomendeKaarten(lidSamen, 'voorbeeldstad', REGISTER), []);
  assert.deepEqual(meekomendeKaarten([...lidA, ...lidSamen], 'voorbeeldstad', REGISTER), [], 'wie er zelf aan gekoppeld is, krijgt hem niet dubbel');
  assert.deepEqual(meekomendeKaarten(beheerderAlles, 'voorbeeldstad', REGISTER), [], 'alle partijen: er komt niets bij');
  assert.deepEqual(meekomendeKaarten(lidA, 'proefdorp', REGISTER), []);
  assert.deepEqual(meekomendeKaarten(lidA, 'voorbeeldstad', undefined), []);
  assert.deepEqual(meekomendeKaarten(undefined, 'voorbeeldstad', REGISTER), []);

  // Voor elke koppeling en elke partij: open bij de poort ⇔ een eigen
  // koppeling of een gemelde gezamenlijke kaart. Zo kan het menu van de schil
  // niet iets tonen wat de poort weigert, of iets weglaten wat hij opent.
  const registers = [REGISTER, [], [...REGISTER, { id: 'oud-verbond', naam: 'Oud Verbond', onderdelen: ['lokaal-belang', 'oude-partij'] }],
    [...REGISTER, { id: 'groot-verbond', naam: 'Groot Verbond', onderdelen: ['samen-verder', 'lokaal-belang'], vooruitblik: true }],
    GENEST, [...REGISTER, ...GENEST.filter((p) => !REGISTER.some((r) => r.id === p.id))]];
  const stellen = [[], lidA, lidB, lidSamen, beheerderA, beheerderAlles, [...lidA, ...lidB], [...lidA, ...lidSamen],
    [{ gemeente: 'proefdorp', partij: 'lokaal-belang', rol: 'partij_lid' }], [...lidA, ...beheerderAlles],
    lidVan('roos-eik'), lidVan('roos'), lidVan('drie-samen'), [...lidVan('roos-eik'), ...lidB], lidVan('roos-eik', 'proefdorp')];
  for (const register of registers) {
    for (const koppelingen of stellen) {
      const gemeld = meekomendeKaarten(koppelingen, 'voorbeeldstad', register).map((k) => k.partij);
      for (const partij of ['lokaal-belang', 'dorpspartij', 'samen-verder', 'oud-verbond', 'groot-verbond', 'oude-partij', 'roos', 'eik', 'roos-eik', 'drie-samen']) {
        const eigen = koppelingen.some((k) => k.gemeente === 'voorbeeldstad' && (k.partij == null || k.partij === partij));
        assert.equal(magPartij(gewoon, koppelingen, 'voorbeeldstad', partij, register), eigen || gemeld.includes(partij),
          `${JSON.stringify(koppelingen)} → ${partij}`);
      }
    }
  }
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

test('wie een onderdeel beheert, beheert de combinatie en het andere onderdeel niet', () => {
  const doel = (partij, rol = 'partij_lid', slug = 'voorbeeldstad') => ({ slug, partij, rol });
  const bekend = REGISTER.map((p) => p.id);
  // De beheerder van onderdeel A ziet de gezamenlijke kaart …
  assert.equal(magPartij(gewoon, beheerderA, 'voorbeeldstad', 'samen-verder', REGISTER), true);
  // … maar zijn bereik is zijn eigen partij gebleven.
  assert.deepEqual([...beheerBereik(beheerderA)], [['voorbeeldstad', ['lokaal-belang']]]);
  assert.equal(bezwaarTegenToekennen(gewoon, beheerderA, doel('lokaal-belang'), bekend), null);
  assert.match(bezwaarTegenToekennen(gewoon, beheerderA, doel('samen-verder'), bekend), /buiten/, 'geen leden bij de combinatie');
  assert.match(bezwaarTegenToekennen(gewoon, beheerderA, doel('dorpspartij'), bekend), /buiten/, 'geen leden bij het andere onderdeel');
  assert.match(bezwaarTegenToekennen(gewoon, beheerderA, doel('samen-verder', 'partij_beheerder'), bekend), /buiten/);
  assert.equal(magIntrekken(gewoon, beheerderA, doel('samen-verder')), false);
  assert.equal(magIntrekken(gewoon, beheerderA, doel('dorpspartij')), false);
  assert.equal(zichtbaarVoorBeheerder(gewoon, beheerderA, 'voorbeeldstad', { partij: 'samen-verder' }), false,
    'wie er aan de combinatie is gekoppeld, gaat hem niet aan');
  assert.equal(zichtbaarVoorBeheerder(gewoon, beheerderA, 'voorbeeldstad', { partij: 'dorpspartij' }), false);

  // Rechtstreeks aan de combinatie koppelen doet wie dat altijd al mocht.
  assert.equal(bezwaarTegenToekennen(admin, [], doel('samen-verder'), bekend), null);
  assert.equal(bezwaarTegenToekennen(admin, [], doel('samen-verder', 'partij_beheerder'), bekend), null);
  assert.equal(bezwaarTegenToekennen(gewoon, beheerderAlles, doel('samen-verder'), bekend), null);
  assert.match(bezwaarTegenToekennen(gewoon, beheerderAlles, doel('samen-verder', 'partij_beheerder'), bekend), /buiten/);
  // En wie de platformbeheerder als beheerder van de combinatie heeft
  // aangewezen, beheert haar leden en niet die van de onderdelen.
  assert.equal(bezwaarTegenToekennen(gewoon, beheerderSamen, doel('samen-verder'), bekend), null);
  assert.match(bezwaarTegenToekennen(gewoon, beheerderSamen, doel('lokaal-belang'), bekend), /buiten/);
  assert.match(bezwaarTegenToekennen(gewoon, beheerderSamen, doel('dorpspartij'), bekend), /buiten/);
  assert.equal(magIntrekken(gewoon, beheerderSamen, doel('lokaal-belang')), false);
  assert.equal(zichtbaarVoorBeheerder(gewoon, beheerderSamen, 'voorbeeldstad', { partij: 'lokaal-belang' }), false);
  // Een lid, van een onderdeel of van de combinatie, nodigt niemand uit.
  assert.match(bezwaarTegenToekennen(gewoon, lidA, doel('samen-verder'), bekend), /buiten/);
  assert.match(bezwaarTegenToekennen(gewoon, lidSamen, doel('samen-verder'), bekend), /buiten/);
  assert.equal(beheertIn(gewoon, lidSamen, 'voorbeeldstad'), false);
  // Een combinatie zonder vooruitblik heeft geen campagnedeel: ook de
  // platformbeheerder koppelt er niemand aan.
  assert.match(bezwaarTegenToekennen(admin, [], doel('oud-verbond'), bekend), /geen campagnedeel/);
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
    // Een aangekondigde samenvoeging: de onderdelen deden in 2026 nog apart mee.
    { id: 'samen-verder', naam: 'Samen Verder', onderdelen: ['lokaal-belang', 'samen'], vooruitblik: true,
      lijsten: { GR2026: { nrs: [1, 3], via: 'onderdelen' } } },
    // Dezelfde vorm zonder vooruitblik: een optelsom die niet samengaat.
    { id: 'oud-verbond', naam: 'Oud Verbond', onderdelen: ['lokaal-belang', 'samen'], lijsten: { GR2026: { nrs: [1, 3], via: 'onderdelen' } } },
  ],
};

test('een campagnedeel is er voor een eigen lijst bij de laatste raadsverkiezing, of voor een aangekondigde samenvoeging', () => {
  assert.deepEqual(partijenMetCampagnedeel(MANIFEST), [
    { id: 'lokaal-belang', naam: 'Lokaal Belang' },
    { id: 'samen', naam: 'Samen' },
    { id: 'samen-verder', naam: 'Samen Verder', onderdelen: ['lokaal-belang', 'samen'], vooruitblik: true },
  ]);
  assert.deepEqual(partijenMetCampagnedeel({ verkiezingen: [{ id: 'TK2025', soort: 'TK' }], partijen: [] }), []);
  assert.deepEqual(partijenMetCampagnedeel(null), []);
});

test('de regel voor het campagnedeel, geval voor geval (dezelfde als in de pijplijn en de schil)', () => {
  const partij = (lijst, rest = {}) => ({ id: 'proef', lijsten: lijst === undefined ? {} : { GR2026: lijst }, ...rest });
  const gevallen = [
    ['eigen lijst', partij({ nrs: [1] }), true],
    ['eigen lijst, ook als de partij onderdelen heeft', partij({ nrs: [1] }, { onderdelen: ['a', 'b'] }), true],
    ['eigen lijst van een aangekondigde samenvoeging', partij({ nrs: [1] }, { onderdelen: ['a', 'b'], vooruitblik: true }), true],
    ['deed niet mee', partij(undefined), false],
    ['deed niet mee, wel vooruitblik', partij(undefined, { vooruitblik: true }), false],
    ['op een gezamenlijke lijst', partij({ nrs: [1], via: 'gezamenlijk' }), false],
    ['op een gezamenlijke lijst, met vooruitblik', partij({ nrs: [1], via: 'gezamenlijk' }, { vooruitblik: true }), false],
    ['optelsom zonder vooruitblik', partij({ nrs: [1, 2], via: 'onderdelen' }, { onderdelen: ['a', 'b'] }), false],
    ['optelsom met vooruitblik', partij({ nrs: [1, 2], via: 'onderdelen' }, { onderdelen: ['a', 'b'], vooruitblik: true }), true],
    ['optelsom met vooruitblik, één onderdeel deed mee', partij({ nrs: [1], via: 'onderdelen', ontbreekt: ['b'] }, { onderdelen: ['a', 'b'], vooruitblik: true }), true],
    ['vooruitblik moet letterlijk true zijn', partij({ nrs: [1, 2], via: 'onderdelen' }, { onderdelen: ['a', 'b'], vooruitblik: 'true' }), false],
    ['vooruitblik: false', partij({ nrs: [1, 2], via: 'onderdelen' }, { onderdelen: ['a', 'b'], vooruitblik: false }), false],
    ['een onbekende soort lijst', partij({ nrs: [1], via: 'iets-anders' }, { vooruitblik: true }), false],
  ];
  for (const [wat, p, verwacht] of gevallen) assert.equal(heeftCampagnedeel(p, 'GR2026'), verwacht, wat);
  assert.equal(heeftCampagnedeel(null, 'GR2026'), false);
  assert.equal(heeftCampagnedeel({ id: 'proef' }, 'GR2026'), false);
});

test('het register geeft onderdelen en vooruitblik alleen door waar ze kloppen', () => {
  const manifest = (partij) => ({ verkiezingen: [{ id: 'GR2026', soort: 'GR' }], partijen: [partij] });
  const eigen = { id: 'samen', naam: 'Samen', lijsten: { GR2026: { nrs: [1] } } };
  // Een gezamenlijke partij met een eigen lijst: de onderdelen erbij, en vooruitblik als dat er staat.
  assert.deepEqual(partijenMetCampagnedeel(manifest({ ...eigen, onderdelen: ['a', 'b'] })), [{ id: 'samen', naam: 'Samen', onderdelen: ['a', 'b'] }]);
  assert.deepEqual(partijenMetCampagnedeel(manifest({ ...eigen, onderdelen: ['a', 'b'], vooruitblik: true })),
    [{ id: 'samen', naam: 'Samen', onderdelen: ['a', 'b'], vooruitblik: true }]);
  // Is één onderdeel geen partij-id, dan vervallen ze allemaal: de toegangsregels
  // vragen of ALLE onderdelen van een lijst in een samenvoeging opgaan, en een
  // lijst waar de helft uit is weggelaten zou daar ten onrechte aan voldoen.
  // Zonder onderdelen is er ook geen vooruitblik om door te geven.
  for (const fout of ['../b', 7, null, 'Hoofdletter', ['b']]) {
    assert.deepEqual(partijenMetCampagnedeel(manifest({ ...eigen, onderdelen: ['a', fout], vooruitblik: true })),
      [{ id: 'samen', naam: 'Samen' }], JSON.stringify(fout));
  }
  {
    // Het geval zelf: 'half' gaat maar met één van haar twee onderdelen in
    // 'groot' op. Het manifest noemt het andere met een fout id; daar mag geen
    // toegang uit volgen.
    const register = partijenMetCampagnedeel({ verkiezingen: [{ id: 'GR2026', soort: 'GR' }], partijen: [
      { id: 'half', naam: 'Half', onderdelen: ['a', 'Fout Id'], lijsten: { GR2026: { nrs: [1] } } },
      { id: 'groot', naam: 'Groot', onderdelen: ['a', 'c'], vooruitblik: true, lijsten: { GR2026: { nrs: [2, 3], via: 'onderdelen' } } },
    ] });
    assert.equal(magPartij(gewoon, lidVan('half'), 'voorbeeldstad', 'groot', register), false);
    assert.equal(magPartij(gewoon, lidVan('a'), 'voorbeeldstad', 'groot', register), true);
  }
  for (const onderdelen of [undefined, null, 'a', [], { 0: 'a' }, [7]]) {
    assert.deepEqual(partijenMetCampagnedeel(manifest({ ...eigen, onderdelen, vooruitblik: true })), [{ id: 'samen', naam: 'Samen' }], JSON.stringify(onderdelen));
  }
  for (const vooruitblik of [false, 'true', 1, null]) {
    assert.deepEqual(partijenMetCampagnedeel(manifest({ ...eigen, onderdelen: ['a', 'b'], vooruitblik })), [{ id: 'samen', naam: 'Samen', onderdelen: ['a', 'b'] }], String(vooruitblik));
  }
});

test('de toetsgegevens: één aangekondigde samenvoeging, en twee combinaties zonder campagnedeel', async () => {
  // Dezelfde map gebruiken keten.test.mjs en deploy/toets_keten.sh; hier
  // staat vast wat ze ervan mogen verwachten, ook zonder database of docker.
  const lees = async (slug) => JSON.parse(await readFile(new URL(`./testdata/data/gemeenten/${slug}/manifest.json`, import.meta.url), 'utf8'));
  const stad = partijenMetCampagnedeel(await lees('voorbeeldstad'));
  assert.deepEqual(stad, [
    { id: 'lokaal-belang', naam: 'Lokaal Belang' },
    { id: 'dorpspartij', naam: 'Dorpspartij' },
    { id: 'samen-verder', naam: 'Samen Verder', onderdelen: ['lokaal-belang', 'dorpspartij'], vooruitblik: true },
  ], 'oud-verbond (geen vooruitblik) en oude-partij (deed niet mee) hebben geen campagnedeel');
  const dorp = partijenMetCampagnedeel(await lees('proefdorp'));
  assert.deepEqual(dorp, [{ id: 'lokaal-belang', naam: 'Lokaal Belang' }, { id: 'dorpspartij', naam: 'Dorpspartij' }],
    'dorp-en-belang heeft dezelfde vorm als samen-verder, maar is niet aangekondigd');

  const lid = (gemeente, partij) => [{ gemeente, partij, rol: 'partij_lid' }];
  assert.equal(magPartij(gewoon, lid('voorbeeldstad', 'lokaal-belang'), 'voorbeeldstad', 'samen-verder', stad), true);
  assert.equal(magPartij(gewoon, lid('voorbeeldstad', 'lokaal-belang'), 'voorbeeldstad', 'oud-verbond', stad), false);
  assert.equal(magPartij(gewoon, lid('voorbeeldstad', 'lokaal-belang'), 'voorbeeldstad', 'dorpspartij', stad), false);
  assert.equal(magPartij(gewoon, lid('proefdorp', 'lokaal-belang'), 'proefdorp', 'dorp-en-belang', dorp), false);
  assert.equal(magPartij(gewoon, lid('proefdorp', 'dorpspartij'), 'proefdorp', 'dorp-en-belang', dorp), false);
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
  assert.deepEqual((await register.partijenVan('voorbeeldstad')).map((p) => p.id), ['lokaal-belang', 'samen', 'samen-verder']);
  assert.deepEqual(await register.partijenVan('../weg'), [], 'geen pad buiten de datamap');
  assert.deepEqual(await register.partijenVan('bestaat-niet'), []);
  kapot = true;
  tijd += 120_000;
  assert.equal((await register.gemeenten()).length, 1, 'de vorige stand blijft gelden');
  assert.equal((await register.partijenVan('voorbeeldstad')).length, 3);
  // Maar niet zonder einde: tot en met HOUDBAAR_MS na de laatste geslaagde
  // lezing (op tijd 0), daarna is er geen stand meer. Voor de gemeenten is dat
  // een fout, net als bij een register dat nooit iets las.
  tijd = HOUDBAAR_MS;
  assert.equal((await register.gemeenten()).length, 1, 'op de grens');
  tijd = HOUDBAAR_MS + 1;
  await assert.rejects(() => register.gemeenten(), /niet te lezen.*bezig met schrijven/);
  await assert.rejects(() => register.synchroniseer({ query: async () => { throw new Error('er wordt niets geschreven'); } }), /niet te lezen/);
  assert.deepEqual(await register.partijenVan('voorbeeldstad'), []);

  const opdrachten = [];
  kapot = false;
  tijd += 120_000;
  index = { gemeenten: [...index.gemeenten, { code: 'GM9002', slug: 'proefdorp', naam: 'Proefdorp' }] };
  assert.equal(await register.synchroniseer({ query: async (sql, waarden) => { opdrachten.push(waarden); } }), 2);
  assert.deepEqual(opdrachten, [['GM9001', 'voorbeeldstad', 'Voorbeeldstad'], ['GM9002', 'proefdorp', 'Proefdorp']]);
  await assert.rejects(() => maakRegister('/leeg', { lees: async () => { throw new Error('geen map'); } }).gemeenten(), /niet te lezen/);
});

test('zonder leesbaar manifest geen gezamenlijke kaart; een ingetrokken samenvoeging sluit hem weer', async () => {
  let tijd = 0;
  let inhoud = null;                    // null: het manifest is niet te lezen
  const lees = async () => { if (inhoud === null) throw new Error('niet te lezen'); return JSON.stringify(inhoud); };
  const stil = console.error;
  console.error = () => {};             // het register meldt de leesfout; hier is dat de bedoeling
  try {
    const register = maakRegister('/data', { nu: () => tijd, lees });
    const mag = async (partij) => magPartij(gewoon, lidA, 'voorbeeldstad', partij, await register.partijenVan('voorbeeldstad'));
    // Nooit gelezen: alleen de eigen koppeling geldt.
    assert.equal(await mag('samen-verder'), false);
    assert.equal(await mag('lokaal-belang'), true);
    // Leesbaar: de gezamenlijke kaart gaat open, het andere onderdeel niet.
    inhoud = MANIFEST;
    tijd += 120_000;
    assert.equal(await mag('samen-verder'), true);
    assert.equal(await mag('samen'), false);
    assert.equal(await mag('oud-verbond'), false);
    // Even niet te lezen (de pijplijn schrijft): de laatste stand blijft gelden.
    inhoud = null;
    tijd += 120_000;
    assert.equal(await mag('samen-verder'), true);
    // De samenvoeging is van de baan: bij de volgende keer lezen is de kaart dicht.
    inhoud = { ...MANIFEST, partijen: MANIFEST.partijen.map(({ vooruitblik, ...rest }) => rest) };
    tijd += 120_000;
    assert.equal(await mag('samen-verder'), false);
    assert.equal(await mag('lokaal-belang'), true);
  } finally {
    console.error = stil;
  }
});

test('een manifest dat onleesbaar blijft, houdt de gezamenlijke kaart hooguit tien minuten open', async () => {
  assert.equal(HOUDBAAR_MS, 10 * 60_000);
  let tijd = 1_000_000;
  let inhoud = MANIFEST;
  let gelezen = 0;
  const lees = async () => { gelezen += 1; if (inhoud === null) throw new Error('niet te lezen'); return JSON.stringify(inhoud); };
  const stil = console.error;
  console.error = () => {};             // het register meldt elke leesfout; hier is dat de bedoeling
  try {
    const register = maakRegister('/data', { nu: () => tijd, lees });
    const partijen = async () => (await register.partijenVan('voorbeeldstad')).map((p) => p.id);
    const mag = async (partij) => magPartij(gewoon, lidA, 'voorbeeldstad', partij, await register.partijenVan('voorbeeldstad'));
    const toekennen = async () => bezwaarTegenToekennen(admin, [], { slug: 'voorbeeldstad', partij: 'samen', rol: 'partij_lid' }, await partijen());

    const laatstGelukt = tijd;
    assert.equal(await mag('samen-verder'), true);
    assert.equal(await toekennen(), null);

    // Vanaf nu is het manifest weg. Elke minuut een nieuwe poging; de oude
    // stand geldt tot en met tien minuten na de laatste geslaagde lezing.
    inhoud = null;
    for (const minuut of [1, 2, 5, 9]) {
      tijd = laatstGelukt + minuut * 60_000;
      assert.equal(await mag('samen-verder'), true, `na ${minuut} minuten`);
    }
    tijd = laatstGelukt + HOUDBAAR_MS - 1;
    assert.equal(await mag('samen-verder'), true, 'vlak voor de grens');
    tijd = laatstGelukt + HOUDBAAR_MS;
    assert.equal(await mag('samen-verder'), true, 'op de grens');

    // Voorbij de grens: een lege lijst. Geen gezamenlijke kaart en niemand
    // toe te kennen; de koppeling aan de partij zelf hangt er niet van af.
    // De poging op 9 minuten telt nog als vers: de grens geldt ook dan.
    const pogingen = gelezen;
    tijd = laatstGelukt + HOUDBAAR_MS + 1;
    assert.deepEqual(await partijen(), []);
    assert.equal(gelezen, pogingen, 'er is niet opnieuw gelezen; de grens hangt aan de klok, niet aan een nieuwe poging');
    assert.equal(await mag('samen-verder'), false);
    assert.equal(await mag('lokaal-belang'), true);
    assert.match(await toekennen(), /geen campagnedeel/);
    // En het blijft leeg, hoe lang het ook duurt en hoe vaak er ook gevraagd wordt.
    for (const minuut of [11, 12, 60, 24 * 60]) {
      tijd = laatstGelukt + minuut * 60_000;
      assert.deepEqual(await partijen(), [], `na ${minuut} minuten`);
    }
    assert.ok(gelezen > pogingen, 'het register blijft het wel proberen');

    // Weer leesbaar: bij de volgende poging geldt het manifest zoals het er nu staat.
    inhoud = MANIFEST;
    tijd += 60_000;
    assert.deepEqual(await partijen(), ['lokaal-belang', 'samen', 'samen-verder']);
    assert.equal(await mag('samen-verder'), true);

    // De tien minuten tellen vanaf de laatste geslaagde lezing, niet vanaf de
    // eerste: een manifest dat tussendoor leesbaar was, begint opnieuw.
    const opnieuw = tijd;
    inhoud = null;
    tijd = opnieuw + HOUDBAAR_MS;
    assert.equal(await mag('samen-verder'), true);
    tijd = opnieuw + HOUDBAAR_MS + 1;
    assert.equal(await mag('samen-verder'), false);

    // Een gemeente staat op zichzelf: de ene onleesbaar maakt de andere niet leeg.
    let stuk = false;
    const perGemeente = maakRegister('/data', { nu: () => tijd, lees: async (pad) => {
      if (stuk && pad.includes('/voorbeeldstad/')) throw new Error('niet te lezen');
      return JSON.stringify(MANIFEST);
    } });
    await perGemeente.partijenVan('voorbeeldstad');
    stuk = true;
    tijd += HOUDBAAR_MS + 60_000;
    assert.deepEqual(await perGemeente.partijenVan('voorbeeldstad'), []);
    assert.equal((await perGemeente.partijenVan('proefdorp')).length, 3);
  } finally {
    console.error = stil;
  }
});
