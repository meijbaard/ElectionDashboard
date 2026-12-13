import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Manifest, Uitslag } from './soorten.ts'
import { buurtcijfers, grootste, lijstregels, opkomst, reeks, standVanPartij, vorigeVanSoort } from './uitslag.ts'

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
