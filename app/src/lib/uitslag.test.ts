import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Manifest, Uitslag } from './soorten.ts'
import { buurtcijfers, grootste, lijstregels, opkomst, opkomstPerBuurt, raadEnKamer, reeks, standVanPartij, stemmenInBuurt, vorigeVanSoort } from './uitslag.ts'

// Een verzonnen gemeente: twee partijen die in 2022 apart en in 2026 samen meededen.
const manifest = {
  telt_mee_in_buurt: ['vast'],
  verkiezingen: [
    { id: 'GR2022', soort: 'GR', datum: '2022-03-16', naam: 'Gemeenteraad 2022', stembureaus: 3 },
    { id: 'TK2023', soort: 'TK', datum: '2023-11-22', naam: 'Tweede Kamer 2023', stembureaus: 3 },
    { id: 'GR2026', soort: 'GR', datum: '2026-03-18', naam: 'Gemeenteraad 2026', stembureaus: 3 },
  ],
  partijen: [
    { id: 'a', naam: 'A', kort: 'A', kleur: '#111111', soort: 'landelijk', lijsten: { GR2022: { nrs: [1] }, GR2026: { nrs: [1], via: 'gezamenlijk' } } },
    { id: 'b', naam: 'B', kort: 'B', kleur: '#222222', soort: 'landelijk', lijsten: { GR2022: { nrs: [2] }, GR2026: { nrs: [1], via: 'gezamenlijk' } } },
    { id: 'a-b', naam: 'A-B', kort: 'A-B', kleur: '#333333', soort: 'landelijk', onderdelen: ['a', 'b'], lijsten: { GR2022: { nrs: [1, 2], via: 'onderdelen' }, GR2026: { nrs: [1] } } },
    { id: 'c', naam: 'C', kort: 'C', kleur: '#444444', soort: 'lokaal', lijsten: { GR2022: { nrs: [3] }, GR2026: { nrs: [2] } } },
    { id: 'd', naam: 'D', kort: 'D', kleur: '#555555', soort: 'lokaal', lijsten: { GR2026: { nrs: [3] } } },
  ],
} as unknown as Manifest

const bureau = (id: string, soort: string, buurt: string | null, stemmen: number[]) => ({
  id, naam: id, soort, postcode: null, punt: null, buurt, wijk: null,
  geldig: stemmen.reduce((a, b) => a + b, 0), blanco: 0, ongeldig: 0, stemmen,
})

const gr2022: Uitslag = {
  kiesgerechtigden: 1000, geldig: 500, blanco: 6, ongeldig: 4,
  lijsten: [
    { nr: 1, naam: 'A', partij: 'a', stemmen: 100 },
    { nr: 2, naam: 'B', partij: 'b', stemmen: 150 },
    { nr: 3, naam: 'C', partij: 'c', stemmen: 250 },
  ],
  stembureaus: [bureau('x', 'vast', 'BU1', [60, 90, 100]), bureau('y', 'vast', 'BU2', [40, 60, 150])],
}
const gr2026: Uitslag = {
  kiesgerechtigden: 1000, geldig: 600, blanco: 0, ongeldig: 0,
  lijsten: [
    { nr: 1, naam: 'A-B', partij: 'a-b', stemmen: 240 },
    { nr: 2, naam: 'C', partij: 'c', stemmen: 300 },
    { nr: 3, naam: 'D', partij: 'd', stemmen: 60 },
  ],
  stembureaus: [
    bureau('x', 'vast', 'BU1', [100, 100, 20]),
    bureau('y', 'vast', 'BU1', [40, 50, 10]),
    bureau('s', 'station', 'BU2', [100, 150, 30]),
  ],
  buurt_stemt_in: { BU2: 'BU1', BU3: 'BU1' },
}

test('opkomst telt blanco en ongeldig mee', () => {
  assert.equal(opkomst(gr2022), 0.51)
  assert.equal(opkomst({ ...gr2022, kiesgerechtigden: null }), null)
})

test('de vorige verkiezing is die van dezelfde soort', () => {
  assert.equal(vorigeVanSoort(manifest.verkiezingen, 'GR2026')?.id, 'GR2022')
  assert.equal(vorigeVanSoort(manifest.verkiezingen, 'GR2022'), null)
  assert.equal(vorigeVanSoort(manifest.verkiezingen, 'TK2023'), null)
})

test('een gezamenlijke lijst vergelijkt met de optelsom van haar partijen', () => {
  const ab = manifest.partijen[2]
  assert.deepEqual(standVanPartij(ab, 'GR2022', gr2022), { stemmen: 250, via: 'onderdelen', ontbreekt: undefined })
  const regels = lijstregels(manifest, gr2026, { id: 'GR2022', uitslag: gr2022 })
  // A-B: 40% nu, A + B samen 50% toen.
  assert.equal(Math.round(regels[0].verschil!), -10)
  assert.equal(regels[0].vorigeVia, 'onderdelen')
  // D deed in 2022 niet mee: geen verschil, wel 'nieuw'.
  assert.equal(regels[2].verschil, null)
  assert.equal(regels[2].nieuw, true)
})

test('buurtcijfers tellen gewone stembureaus op en slaan het station over', () => {
  const cijfers = buurtcijfers(manifest, gr2026)
  assert.deepEqual(cijfers.get('BU1')!.stemmen, [140, 150, 30])
  assert.equal(cijfers.get('BU1')!.geldig, 320)
  // BU2 heeft alleen een station: de cijfers komen van BU1 en zijn zo gemarkeerd.
  assert.equal(cijfers.get('BU2')!.viaBuurt, 'BU1')
  assert.deepEqual(cijfers.get('BU2')!.stemmen, [140, 150, 30])
  assert.equal(cijfers.get('BU1')!.viaBuurt, undefined)
})

test('een reeks per buurt volgt de partij door een fusie heen', () => {
  const a = manifest.partijen[0]
  const punten = reeks(manifest, { GR2022: gr2022, GR2026: gr2026 }, a, [manifest.verkiezingen[0], manifest.verkiezingen[2]], 'BU1')
  assert.equal(punten[0].aandeel, 60 / 250)
  assert.equal(punten[1].aandeel, 140 / 320)
  assert.equal(punten[1].via, 'gezamenlijk')
})

test('grootste lijst', () => {
  assert.equal(grootste([3, 9, 4]), 1)
  assert.equal(grootste([0, 0]), -1)
})

// --- Raad tegenover Kamer per buurt ---
// Een tweede verzonnen gemeente, met één partij: het gaat hier alleen om de geldige stemmen.
const kaal = {
  telt_mee_in_buurt: ['vast'],
  verkiezingen: [
    { id: 'TK2021', soort: 'TK', datum: '2021-03-17', naam: 'Tweede Kamer 2021', stembureaus: 6 },
    { id: 'GR2022', soort: 'GR', datum: '2022-03-16', naam: 'Gemeenteraad 2022', stembureaus: 5 },
    { id: 'TK2025', soort: 'TK', datum: '2025-10-29', naam: 'Tweede Kamer 2025', stembureaus: 6 },
  ],
  partijen: [{ id: 'p', naam: 'P', kort: 'P', kleur: '#111111', soort: 'lokaal', lijsten: {} }],
} as unknown as Manifest
const enkel = (stembureaus: ReturnType<typeof bureau>[], buurt_stemt_in?: Record<string, string>): Uitslag => {
  const geldig = stembureaus.reduce((a, b) => a + b.geldig, 0)
  return { kiesgerechtigden: null, geldig, blanco: 0, ongeldig: 0, lijsten: [{ nr: 1, naam: 'P', partij: 'p', stemmen: geldig }], stembureaus, buurt_stemt_in }
}
const kamer2021 = enkel([
  bureau('k1', 'vast', 'BU1', [500]),
  // Bij de Kamer twee stembureaus in BU2, bij de raad maar één.
  bureau('k2', 'vast', 'BU2', [300]), bureau('k3', 'vast', 'BU2', [300]),
  // BU3 had bij de Kamer alleen een station: dat telt niet als eigen stembureau.
  bureau('k4', 'station', 'BU3', [900]),
  bureau('k5', 'vast', 'BU4', [100]),
  bureau('k6', 'vast', 'BU5', [250]),
], { BU3: 'BU1' })
const raad2022 = enkel([
  bureau('r1', 'vast', 'BU1', [300]),
  bureau('r2', 'vast', 'BU2', [350]),
  bureau('r3', 'vast', 'BU3', [400]),
  bureau('r5', 'vast', 'BU5', [200]),
  bureau('r6', 'station', null, [700]),
  // BU4 had bij de raad geen stembureau; haar cijfers zijn die van BU5.
], { BU4: 'BU5' })

test('raad en Kamer: de laatste raad en de Kamer daarvóór', () => {
  const paar = raadEnKamer(kaal.verkiezingen)
  assert.equal(paar?.raad.id, 'GR2022')
  assert.equal(paar?.kamer.id, 'TK2021')
  // Zonder Kamerverkiezing vóór de raad is er niets te vergelijken.
  assert.equal(raadEnKamer(kaal.verkiezingen.slice(1)), null)
  assert.equal(raadEnKamer(kaal.verkiezingen.filter((v) => v.soort === 'TK')), null)
})

test('opkomst per buurt vergelijkt alleen buurten met dezelfde stembureaus', () => {
  const { buurten, gemiddelde } = opkomstPerBuurt(kaal, raad2022, kamer2021)
  const per = new Map(buurten.map((b) => [b.buurt, b]))
  // Vergelijkbaar: beide keren één eigen stembureau.
  assert.deepEqual(per.get('BU1'), { buurt: 'BU1', raad: 300, kamer: 500, verhouding: 0.6, vergelijkbaar: true, stembureaus: { raad: 1, kamer: 1 } })
  assert.equal(per.get('BU5')!.verhouding, 0.8)
  // Een stembureau meer bij de Kamer: wel cijfers, niet vergelijkbaar.
  assert.equal(per.get('BU2')!.kamer, 600)
  assert.equal(per.get('BU2')!.vergelijkbaar, false)
  assert.deepEqual(per.get('BU2')!.stembureaus, { raad: 1, kamer: 2 })
  // Geen eigen stembureau bij de Kamer: de cijfers van BU1 zijn niet die van BU3.
  assert.equal(per.get('BU3')!.kamer, null)
  assert.equal(per.get('BU3')!.verhouding, null)
  assert.equal(per.get('BU3')!.vergelijkbaar, false)
  // Een buurt die bij de raad via een andere buurt stemt, doet niet mee.
  assert.equal(per.has('BU4'), false)
  // Het gemiddelde gaat alleen over BU1 en BU5, het station telt niet.
  assert.equal(gemiddelde, 500 / 750)
  // Vergelijkbaar eerst, van laag naar hoog; daarna de rest.
  assert.deepEqual(buurten.map((b) => b.buurt), ['BU1', 'BU5', 'BU2', 'BU3'])
})

test('zonder vergelijkbare buurten is er geen gemiddelde', () => {
  assert.equal(opkomstPerBuurt(kaal, raad2022, enkel([bureau('k', 'station', 'BU1', [10])])).gemiddelde, null)
})

test('een buurt zonder geldige stemmen bij de raad telt niet mee in het gemiddelde', () => {
  const raad = enkel([bureau('r1', 'vast', 'BU1', [0]), bureau('r2', 'vast', 'BU5', [80])])
  const kamer = enkel([bureau('k1', 'vast', 'BU1', [400]), bureau('k2', 'vast', 'BU5', [100])])
  const { buurten, gemiddelde } = opkomstPerBuurt(kaal, raad, kamer)
  assert.equal(buurten.find((b) => b.buurt === 'BU1')!.vergelijkbaar, false)
  assert.equal(gemiddelde, 0.8)
})

test('stemmen in een buurt per verkiezing, leeg zonder eigen stembureau', () => {
  const uitslagen = { TK2021: kamer2021, GR2022: raad2022, TK2025: enkel([bureau('k', 'vast', 'BU4', [120])]) }
  const punten = stemmenInBuurt(kaal, uitslagen, kaal.verkiezingen, 'BU4')
  assert.deepEqual(punten.map((p) => [p.verkiezing.id, p.geldig, p.stembureaus]), [['TK2021', 100, 1], ['GR2022', null, null], ['TK2025', 120, 1]])
})
