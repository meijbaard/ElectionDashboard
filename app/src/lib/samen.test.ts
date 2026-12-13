import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aangekondigd, eigenLijsten, samenNaarAdres, samenUitAdres, zelfdeLijsten } from './samen.ts'
import type { Partij, VerwanteLijsten } from './soorten.ts'

// Verzonnen partijen. Lokaal Belang en Dorpspartij deden bij GR2026 apart mee
// en bij TK2025 op één lijst; hun samenvoeging is aangekondigd. Bij GR2022 deed
// alleen Lokaal Belang mee. Oud Verbond is een optelsom zonder aankondiging.
const partij = (id: string, lijsten: Record<string, VerwanteLijsten>, extra: Partial<Partij> = {}): Partij => ({
  id, naam: id, kort: id, kleur: '#888888', soort: 'lokaal', lijsten, ...extra,
})
const PARTIJEN: Partij[] = [
  partij('lokaal-belang', { GR2022: { nrs: [2] }, TK2025: { nrs: [4], via: 'gezamenlijk' }, GR2026: { nrs: [1] } }),
  partij('oude-partij', { GR2022: { nrs: [1] }, TK2025: { nrs: [1] }, GR2026: { nrs: [2] } }),
  partij('dorpspartij', { TK2025: { nrs: [4], via: 'gezamenlijk' }, GR2026: { nrs: [3] } }),
  partij('samen-lokaal', {
    GR2022: { nrs: [2], via: 'onderdelen', ontbreekt: ['dorpspartij'] }, TK2025: { nrs: [4] }, GR2026: { nrs: [1, 3], via: 'onderdelen' },
  }, { naam: 'Samen Lokaal', kort: 'SL', onderdelen: ['lokaal-belang', 'dorpspartij'], vooruitblik: true }),
  partij('oud-verbond', { GR2026: { nrs: [2, 3], via: 'onderdelen' } }, { onderdelen: ['oude-partij', 'dorpspartij'] }),
]
const NRS = { GR2022: [1, 2], TK2025: [1, 4], GR2026: [1, 2, 3] }

test('een eigen lijst is een ingang zonder omweg', () => {
  assert.deepEqual(eigenLijsten(PARTIJEN[0], 'GR2026'), [1])
  assert.deepEqual(eigenLijsten(PARTIJEN[0], 'TK2025'), [])
  assert.deepEqual(eigenLijsten(PARTIJEN[3], 'GR2026'), [])
  assert.deepEqual(eigenLijsten(PARTIJEN[2], 'GR2022'), [])
  assert.deepEqual(eigenLijsten(undefined, 'GR2026'), [])
})

test('de keuze uit het adres wordt de lijsten van deze verkiezing', () => {
  assert.deepEqual(samenUitAdres('lokaal-belang,dorpspartij', PARTIJEN, 'GR2026', NRS.GR2026), [1, 3])
  assert.deepEqual(samenUitAdres('dorpspartij,lokaal-belang', PARTIJEN, 'GR2026', NRS.GR2026), [3, 1])
  assert.deepEqual(samenUitAdres(' lokaal-belang , oude-partij ', PARTIJEN, 'GR2026', NRS.GR2026), [1, 2])
  // Dubbel genoemd telt één keer; het veld mag ook twee keer in het adres staan.
  assert.deepEqual(samenUitAdres('oude-partij,oude-partij', PARTIJEN, 'GR2026', NRS.GR2026), [2])
  assert.deepEqual(samenUitAdres(['lokaal-belang', 'dorpspartij', null], PARTIJEN, 'GR2026', NRS.GR2026), [1, 3])
})

test('wat bij deze verkiezing niet apart meedeed valt stil af', () => {
  // Bij de Kamerverkiezing stonden beide op één lijst: er valt niets samen te voegen.
  assert.deepEqual(samenUitAdres('lokaal-belang,dorpspartij', PARTIJEN, 'TK2025', NRS.TK2025), [])
  // Die gezamenlijke lijst is daar zelf wel een lijst.
  assert.deepEqual(samenUitAdres('samen-lokaal,oude-partij', PARTIJEN, 'TK2025', NRS.TK2025), [4, 1])
  // Een optelsom is geen lijst op het stembiljet.
  assert.deepEqual(samenUitAdres('samen-lokaal,oud-verbond', PARTIJEN, 'GR2026', NRS.GR2026), [])
  assert.deepEqual(samenUitAdres('lokaal-belang,dorpspartij', PARTIJEN, 'GR2022', NRS.GR2022), [2])
  assert.deepEqual(samenUitAdres('bestaat-niet,__proto__,constructor,,lokaal-belang', PARTIJEN, 'GR2026', NRS.GR2026), [1])
  // Een lijst die het manifest noemt maar de uitslag niet heeft, wordt niet aangevinkt.
  assert.deepEqual(samenUitAdres('lokaal-belang,dorpspartij', PARTIJEN, 'GR2026', [1, 2]), [1])
  for (const leeg of [undefined, null, '', ',', 42, {}, [], [42]]) {
    assert.deepEqual(samenUitAdres(leeg, PARTIJEN, 'GR2026', NRS.GR2026), [])
  }
  assert.deepEqual(samenUitAdres('lokaal-belang', PARTIJEN, 'GR2030', []), [])
})

test('de keuze gaat als partij-id het adres in, en komt er gelijk weer uit', () => {
  assert.equal(samenNaarAdres([3, 1], PARTIJEN, 'GR2026'), 'lokaal-belang,dorpspartij')
  assert.equal(samenNaarAdres([1, 3], PARTIJEN, 'GR2026'), 'lokaal-belang,dorpspartij')
  assert.equal(samenNaarAdres([4, 1], PARTIJEN, 'TK2025'), 'oude-partij,samen-lokaal')
  assert.equal(samenNaarAdres([2], PARTIJEN, 'GR2026'), 'oude-partij')
  assert.equal(samenNaarAdres([], PARTIJEN, 'GR2026'), undefined)
  // Een lijst zonder partij in het manifest kan het adres niet in.
  assert.equal(samenNaarAdres([9], PARTIJEN, 'GR2026'), undefined)
  for (const [verkiezing, nrs] of Object.entries(NRS)) {
    for (const keuze of [nrs, nrs.slice(0, 1), nrs.slice(1), [...nrs].reverse()]) {
      const terug = samenUitAdres(samenNaarAdres(keuze, PARTIJEN, verkiezing), PARTIJEN, verkiezing, nrs)
      assert.ok(zelfdeLijsten(terug, keuze), `${verkiezing} ${keuze.join(',')}`)
    }
  }
})

test('dezelfde lijsten, in welke volgorde ook', () => {
  assert.equal(zelfdeLijsten([1, 3], [3, 1]), true)
  assert.equal(zelfdeLijsten([], []), true)
  assert.equal(zelfdeLijsten([1], [1, 3]), false)
  assert.equal(zelfdeLijsten([1, 2], [1, 3]), false)
})

test('een knop per aangekondigde samenvoeging, alleen waar de onderdelen apart meededen', () => {
  const bijRaad = aangekondigd(PARTIJEN, 'GR2026', NRS.GR2026)
  assert.equal(bijRaad.length, 1)
  assert.equal(bijRaad[0].partij.kort, 'SL')
  assert.deepEqual(bijRaad[0].onderdelen.map((p) => p.id), ['lokaal-belang', 'dorpspartij'])
  assert.deepEqual(bijRaad[0].nrs, [1, 3])
  // De knop zet precies de keuze die ook in het adres past.
  assert.equal(samenNaarAdres(bijRaad[0].nrs, PARTIJEN, 'GR2026'), 'lokaal-belang,dorpspartij')

  // Al op één lijst, of een onderdeel deed niet mee: geen knop.
  assert.deepEqual(aangekondigd(PARTIJEN, 'TK2025', NRS.TK2025), [])
  assert.deepEqual(aangekondigd(PARTIJEN, 'GR2022', NRS.GR2022), [])
  assert.deepEqual(aangekondigd(PARTIJEN, 'GR2026', [1, 2]), [])
  // Zonder aankondiging geen knop, ook niet voor een optelsom die wel apart meedeed.
  assert.deepEqual(aangekondigd(PARTIJEN.filter((p) => p.id !== 'samen-lokaal'), 'GR2026', NRS.GR2026), [])
  // Een onderdeel dat het manifest niet kent: geen knop en geen fout.
  const kapot = PARTIJEN.map((p) => (p.id === 'samen-lokaal' ? { ...p, onderdelen: ['lokaal-belang', 'bestaat-niet'] } : p))
  assert.deepEqual(aangekondigd(kapot, 'GR2026', NRS.GR2026), [])
})
