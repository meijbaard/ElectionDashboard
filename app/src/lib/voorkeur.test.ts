import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Kandidaat, Kandidatenlijst, Uitslag, VerkiezingRegel } from './soorten.ts'
import { kandidaatPerBuurt, kandidaatPerBureau, kiesLijst, kiesVerkiezing, metKandidaten, partijVoorAdres, status } from './voorkeur.ts'

// Voorbeeldstad: verzonnen. Vier stembureaus, waarvan één op het station en één zonder buurt.
const verkiezingen: VerkiezingRegel[] = [
  { id: 'GR2018', soort: 'GR', datum: '2018-03-21', naam: 'Gemeenteraad 2018', stembureaus: 4 },
  { id: 'GR2022', soort: 'GR', datum: '2022-03-16', naam: 'Gemeenteraad 2022', stembureaus: 4, kandidaten: true },
  { id: 'TK2025', soort: 'TK', datum: '2025-10-29', naam: 'Tweede Kamer 2025', stembureaus: 4 },
  { id: 'GR2026', soort: 'GR', datum: '2026-03-18', naam: 'Gemeenteraad 2026', stembureaus: 4, kandidaten: true },
]

const kandidaat = (nr: number, per_bureau: number[], rest: Partial<Kandidaat> = {}): Kandidaat => ({
  nr, naam: `Kandidaat ${nr}`, woonplaats: 'Voorbeeldstad', stemmen: per_bureau.reduce((a, b) => a + b, 0),
  gekozen: false, met_voorkeur: false, drempel_gehaald: false, per_bureau, ...rest,
})
const lijsten: Kandidatenlijst[] = [
  { nr: 1, naam: 'Lijst Een', partij: 'een', stemmen: 100, zetels: 2, kandidaten: [kandidaat(1, [30, 10, 15, 5]), kandidaat(2, [10, 20, 5, 5])] },
  { nr: 2, naam: 'Lijst Twee', partij: 'twee', stemmen: 40, zetels: 1, kandidaten: [kandidaat(1, [10, 10, 10, 10])] },
  { nr: 3, naam: 'Blanco lijst', partij: null, stemmen: 10, zetels: 0, kandidaten: [kandidaat(1, [4, 3, 2, 1])] },
  { nr: 4, naam: 'Lijst Twee, afdeling Proefdorp', partij: 'twee', stemmen: 8, zetels: 0, kandidaten: [kandidaat(1, [2, 2, 2, 2])] },
]

const bureau = (id: string, soort: string, buurt: string | null, stemmen: number[]) => ({
  id, naam: id, soort, postcode: null, punt: null, buurt, wijk: null,
  geldig: stemmen.reduce((a, b) => a + b, 0), blanco: 0, ongeldig: 0, stemmen,
})
// De kolommen staan bewust in een andere volgorde dan de lijstnummers: de koppeling loopt via het nummer.
const uitslag: Uitslag = {
  kiesgerechtigden: 400, geldig: 158, blanco: 0, ongeldig: 0,
  lijsten: [
    { nr: 2, naam: 'Lijst Twee', partij: 'twee', stemmen: 40 },
    { nr: 1, naam: 'Lijst Een', partij: 'een', stemmen: 100 },
    { nr: 3, naam: 'Blanco lijst', partij: 'blanco', stemmen: 10 },
    { nr: 4, naam: 'Lijst Twee, afdeling Proefdorp', partij: 'twee', stemmen: 8 },
  ],
  stembureaus: [
    bureau('a', 'vast', 'BU1', [10, 40, 4, 2]),
    bureau('b', 'vast', 'BU1', [10, 30, 3, 2]),
    bureau('station', 'station', 'BU2', [10, 20, 2, 2]),
    bureau('c', 'vast', 'BU2', [10, 10, 1, 2]),
  ],
}

test('alleen verkiezingen met kandidaatgegevens zijn te kiezen', () => {
  assert.deepEqual(metKandidaten(verkiezingen).map((v) => v.id), ['GR2022', 'GR2026'])
})

test('de pagina volgt de gekozen verkiezing als daar kandidaten van zijn', () => {
  assert.equal(kiesVerkiezing(verkiezingen, 'GR2022')?.id, 'GR2022')
})

test('bij een Kamerverkiezing, een raadsverkiezing zonder kandidaten of geen keuze: de laatste met kandidaten', () => {
  assert.equal(kiesVerkiezing(verkiezingen, 'TK2025')?.id, 'GR2026')
  assert.equal(kiesVerkiezing(verkiezingen, 'GR2018')?.id, 'GR2026')
  assert.equal(kiesVerkiezing(verkiezingen, null)?.id, 'GR2026')
  assert.equal(kiesVerkiezing(verkiezingen, 'bestaat-niet')?.id, 'GR2026')
})

test('een gemeente zonder kandidaatgegevens heeft geen verkiezing om te tonen', () => {
  assert.equal(kiesVerkiezing(verkiezingen.map(({ kandidaten: _, ...v }) => v), 'GR2026'), null)
  assert.equal(kiesVerkiezing([], null), null)
})

test('de partij uit het adres wijst de lijst aan', () => {
  assert.equal(kiesLijst(lijsten, 'twee')?.nr, 2)
})

test('zonder partij, met een onbekende partij of een partij zonder lijst: de eerste lijst', () => {
  assert.equal(kiesLijst(lijsten, null)?.nr, 1)
  assert.equal(kiesLijst(lijsten, undefined)?.nr, 1)
  assert.equal(kiesLijst(lijsten, '')?.nr, 1)
  assert.equal(kiesLijst(lijsten, 'bestaat-niet')?.nr, 1)
  assert.equal(kiesLijst([], 'een'), null)
})

test('een keuze op lijstnummer gaat voor de partij, zolang dat nummer bestaat', () => {
  assert.equal(kiesLijst(lijsten, 'een', 3)?.nr, 3)
  assert.equal(kiesLijst(lijsten, 'twee', 4)?.nr, 4)
  assert.equal(kiesLijst(lijsten, 'twee', 99)?.nr, 2)
  assert.equal(kiesLijst(lijsten, 'twee', null)?.nr, 2)
})

test('in het adres staat alleen een partij die de lijst ook terugvindt', () => {
  assert.equal(partijVoorAdres(lijsten, lijsten[0]), 'een')
  assert.equal(partijVoorAdres(lijsten, lijsten[1]), 'twee')
  // Geen partij, of de tweede lijst van dezelfde partij: met ?partij= kom je er niet.
  assert.equal(partijVoorAdres(lijsten, lijsten[2]), null)
  assert.equal(partijVoorAdres(lijsten, lijsten[3]), null)
  for (const lijst of lijsten) {
    const partij = partijVoorAdres(lijsten, lijst)
    if (partij) assert.equal(kiesLijst(lijsten, partij)?.nr, lijst.nr)
  }
})

test('gekozen staat er alleen als de officiële uitslag het bevestigt', () => {
  const k = { gekozen: true, met_voorkeur: true, drempel_gehaald: true }
  assert.equal(status(k, 1, 2, true), 'gekozen met voorkeurstemmen')
  assert.equal(status(k, 1, 2, false), 'voorkeurdrempel gehaald')
  assert.equal(status({ gekozen: true, met_voorkeur: false, drempel_gehaald: false }, 2, 2, true), 'gekozen op lijstvolgorde')
  assert.equal(status({ gekozen: true, met_voorkeur: false, drempel_gehaald: false }, 2, 2, false), '')
})

test('wie lager stond dan de lijst zetels kreeg, heeft de lijstvolgorde doorbroken', () => {
  assert.equal(status({ gekozen: true, met_voorkeur: true, drempel_gehaald: true }, 5, 2, true), 'gekozen, de lijstvolgorde doorbroken')
})

test('niet gekozen: alleen de drempel telt', () => {
  assert.equal(status({ gekozen: false, met_voorkeur: false, drempel_gehaald: true }, 4, 2, true), 'voorkeurdrempel gehaald')
  assert.equal(status({ gekozen: false, met_voorkeur: false, drempel_gehaald: false }, 4, 2, true), '')
})

test('per buurt tellen alleen gewone stembureaus mee, en de lijst wordt op nummer gevonden', () => {
  const [een] = lijsten
  const regels = kandidaatPerBuurt(een.kandidaten[0], een, uitslag, ['vast'])
  // Kandidaat 1 haalde 60 van de 100 lijststemmen: gemiddeld 60%.
  // BU1: 30 + 10 = 40 van 40 + 30 = 70. BU2 zonder het station: 5 van 10.
  assert.deepEqual(regels.map((r) => [r.buurt, r.eigen, r.lijst]), [['BU1', 40, 70], ['BU2', 5, 10]])
  assert.ok(Math.abs(regels[0].aandeel! - 40 / 70) < 1e-12)
  assert.ok(Math.abs(regels[0].punten! - (40 / 70 - 0.6) * 100) < 1e-9)
  assert.ok(Math.abs(regels[0].verwacht - 42) < 1e-9)
  assert.equal(regels[1].aandeel, 0.5)
  assert.ok(Math.abs(regels[1].punten! + 10) < 1e-9)
})

test('de buurten staan van de grootste voorsprong naar de grootste achterstand', () => {
  const [een] = lijsten
  // Kandidaat 2: 40 van de 100 gemiddeld; BU1 30 van 70 (43%), BU2 5 van 10 (50%).
  assert.deepEqual(kandidaatPerBuurt(een.kandidaten[1], een, uitslag, ['vast']).map((r) => r.buurt), ['BU2', 'BU1'])
})

test('een buurt waar de lijst geen stem kreeg heeft geen aandeel en staat achteraan', () => {
  const leeg: Uitslag = { ...uitslag, stembureaus: [bureau('a', 'vast', 'BU1', [0, 0, 0, 0]), bureau('b', 'vast', 'BU2', [0, 10, 0, 0])] }
  const [een] = lijsten
  const regels = kandidaatPerBuurt(kandidaat(1, [0, 4]), { ...een, stemmen: 10 }, leeg, ['vast'])
  assert.deepEqual(regels.map((r) => [r.buurt, r.aandeel, r.punten]), [['BU2', 0.4, 0], ['BU1', null, null]])
})

test('een stembureau zonder buurt telt in geen enkele buurt mee', () => {
  const zonder: Uitslag = { ...uitslag, stembureaus: [bureau('a', 'vast', null, [10, 40, 4, 2]), bureau('b', 'vast', 'BU1', [10, 30, 3, 2])] }
  const [een] = lijsten
  assert.deepEqual(kandidaatPerBuurt(een.kandidaten[0], een, zonder, ['vast']).map((r) => [r.buurt, r.eigen, r.lijst]), [['BU1', 10, 30]])
})

test('per stembureau staan alle stembureaus, in de volgorde van de uitslag', () => {
  const [een] = lijsten
  const regels = kandidaatPerBureau(een.kandidaten[0], een, uitslag)
  assert.deepEqual(regels.map((r) => [r.id, r.soort, r.buurt, r.eigen, r.lijst]), [
    ['a', 'vast', 'BU1', 30, 40], ['b', 'vast', 'BU1', 10, 30], ['station', 'station', 'BU2', 15, 20], ['c', 'vast', 'BU2', 5, 10],
  ])
  assert.equal(regels[0].aandeel, 0.75)
  // De optelsom is het totaal van de kandidaat en van de lijst.
  assert.equal(regels.reduce((a, r) => a + r.eigen, 0), een.kandidaten[0].stemmen)
  assert.equal(regels.reduce((a, r) => a + r.lijst, 0), een.stemmen)
})

test('ontbreekt een telling of kent de uitslag de lijst niet, dan telt dat als nul', () => {
  const [een] = lijsten
  const kort = kandidaat(1, [30])
  assert.deepEqual(kandidaatPerBureau(kort, een, uitslag).map((r) => r.eigen), [30, 0, 0, 0])
  const onbekend = { ...een, nr: 99 }
  assert.deepEqual(kandidaatPerBureau(een.kandidaten[0], onbekend, uitslag).map((r) => [r.lijst, r.aandeel]), [[0, null], [0, null], [0, null], [0, null]])
})
