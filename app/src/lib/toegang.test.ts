import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Manifest, Partij, Sessie, Toegang, VerwanteLijsten } from './soorten.ts'
import { heeftCampagnedeel, isVooruitblik, laatsteRaad, magPartij, partijenMetDashboard, partijenVoor } from './toegang.ts'

// Verzonnen gemeente. Lokaal Belang en Dorpspartij deden bij de laatste
// raadsverkiezing apart mee en hebben aangekondigd samen te gaan (Samen Lokaal,
// vooruitblik). Oude Partij en Dorpspartij vormen ook een optelsom (Oud Verbond),
// maar gaan niet samen. Nieuw Links stond alleen op een gezamenlijke lijst.
const partij = (id: string, lijsten: Record<string, VerwanteLijsten>, extra: Partial<Partij> = {}): Partij => ({
  id, naam: id, kort: id, kleur: '#888888', soort: 'lokaal', lijsten, ...extra,
})

const VOORBEELDSTAD = {
  slug: 'voorbeeldstad',
  verkiezingen: [
    { id: 'GR2022', soort: 'GR' }, { id: 'TK2025', soort: 'TK' }, { id: 'GR2026', soort: 'GR' },
  ],
  partijen: [
    partij('samen-lokaal', { GR2022: { nrs: [1, 2], via: 'onderdelen' }, GR2026: { nrs: [1, 3], via: 'onderdelen' } },
      { onderdelen: ['lokaal-belang', 'dorpspartij'], vooruitblik: true }),
    partij('lokaal-belang', { GR2022: { nrs: [1] }, GR2026: { nrs: [1] } }),
    partij('dorpspartij', { GR2022: { nrs: [2] }, GR2026: { nrs: [3] } }),
    partij('oude-partij', { GR2022: { nrs: [3] }, GR2026: { nrs: [2] } }),
    partij('oud-verbond', { GR2026: { nrs: [2, 3], via: 'onderdelen' } }, { onderdelen: ['oude-partij', 'dorpspartij'] }),
    partij('nieuw-links', { GR2026: { nrs: [4], via: 'gezamenlijk' } }),
    partij('verdwenen-lijst', { GR2022: { nrs: [4] } }),
  ],
} as unknown as Manifest

// In Proefdorp doet de samenvoeging al onder eigen naam mee; de onderdelen
// stonden er alleen op die gezamenlijke lijst.
const PROEFDORP = {
  slug: 'proefdorp',
  verkiezingen: [{ id: 'GR2026', soort: 'GR' }],
  partijen: [
    partij('samen-lokaal', { GR2026: { nrs: [1] } }, { onderdelen: ['lokaal-belang', 'dorpspartij'], vooruitblik: true }),
    partij('lokaal-belang', { GR2026: { nrs: [1], via: 'gezamenlijk' } }),
    partij('dorpspartij', { GR2026: { nrs: [1], via: 'gezamenlijk' } }),
    partij('oude-partij', { GR2026: { nrs: [2] } }),
  ],
} as unknown as Manifest

const lid = (...toegang: [string, string | null][]): Sessie => ({
  ingelogd: true, toegang: toegang.map(([gemeente, p]): Toegang => ({ gemeente, partij: p, rol: 'lid' })),
})
const ids = (partijen: Partij[]) => partijen.map((p) => p.id)

test('het campagnedeel hangt aan de laatste raadsverkiezing', () => {
  assert.equal(laatsteRaad(VOORBEELDSTAD), 'GR2026')
  assert.equal(laatsteRaad({ ...VOORBEELDSTAD, verkiezingen: VOORBEELDSTAD.verkiezingen.filter((v) => v.soort !== 'GR') }), null)
})

test('een kansenkaart is er bij een eigen lijst, of bij een vooruitblik op lijsten die apart meededen', () => {
  const [samen, belang, , , verbond, links, verdwenen] = VOORBEELDSTAD.partijen
  assert.equal(heeftCampagnedeel(belang, 'GR2026'), true)
  assert.equal(heeftCampagnedeel(samen, 'GR2026'), true)
  // Een optelsom zonder aangekondigde samenvoeging voert geen campagne.
  assert.equal(heeftCampagnedeel(verbond, 'GR2026'), false)
  // Wie alleen op een gezamenlijke lijst stond hoort bij die lijst, ook met een vooruitblik.
  assert.equal(heeftCampagnedeel(links, 'GR2026'), false)
  assert.equal(heeftCampagnedeel({ ...links, vooruitblik: true }, 'GR2026'), false)
  assert.equal(heeftCampagnedeel(verdwenen, 'GR2026'), false)
  // Alleen de waarde true telt: de pijplijn schrijft het veld nooit anders.
  assert.equal(heeftCampagnedeel({ ...samen, vooruitblik: 'ja' } as unknown as Partij, 'GR2026'), false)

  assert.deepEqual(ids(partijenMetDashboard(VOORBEELDSTAD)), ['samen-lokaal', 'lokaal-belang', 'dorpspartij', 'oude-partij'])
  assert.deepEqual(ids(partijenMetDashboard(PROEFDORP)), ['samen-lokaal', 'oude-partij'])
  assert.deepEqual(partijenMetDashboard({ ...VOORBEELDSTAD, verkiezingen: [] }), [])
})

test('zonder inlog niets, de beheerder en een koppeling aan alle partijen alles', () => {
  for (const p of VOORBEELDSTAD.partijen) {
    assert.equal(magPartij({ ingelogd: false }, VOORBEELDSTAD, p.id), false)
    // Een verlopen sessie met oude koppelingen telt niet.
    assert.equal(magPartij({ ...lid(['voorbeeldstad', null]), ingelogd: false }, VOORBEELDSTAD, p.id), false)
    assert.equal(magPartij({ ingelogd: true, beheerder: true }, VOORBEELDSTAD, p.id), true)
    assert.equal(magPartij(lid(['voorbeeldstad', null]), VOORBEELDSTAD, p.id), true)
    assert.equal(magPartij(lid(['proefdorp', null]), VOORBEELDSTAD, p.id), false)
  }
  assert.equal(magPartij({ ingelogd: true }, VOORBEELDSTAD, 'lokaal-belang'), false)
})

test('een lid van een onderdeel ziet de aangekondigde samenvoeging, niet de kaart van het andere onderdeel', () => {
  const vanBelang = lid(['voorbeeldstad', 'lokaal-belang'])
  assert.equal(magPartij(vanBelang, VOORBEELDSTAD, 'lokaal-belang'), true)
  assert.equal(magPartij(vanBelang, VOORBEELDSTAD, 'samen-lokaal'), true)
  assert.equal(magPartij(vanBelang, VOORBEELDSTAD, 'dorpspartij'), false)
  assert.equal(magPartij(vanBelang, VOORBEELDSTAD, 'oude-partij'), false)

  const vanDorp = lid(['voorbeeldstad', 'dorpspartij'])
  assert.equal(magPartij(vanDorp, VOORBEELDSTAD, 'samen-lokaal'), true)
  assert.equal(magPartij(vanDorp, VOORBEELDSTAD, 'lokaal-belang'), false)
  // Een optelsom zonder vooruitblik gaat niet open voor haar onderdelen.
  assert.equal(magPartij(vanDorp, VOORBEELDSTAD, 'oud-verbond'), false)
  assert.equal(magPartij(lid(['voorbeeldstad', 'oude-partij']), VOORBEELDSTAD, 'oud-verbond'), false)
  assert.equal(magPartij(lid(['voorbeeldstad', 'oude-partij']), VOORBEELDSTAD, 'samen-lokaal'), false)
})

test('een koppeling aan de samenvoeging zelf opent de kaarten van de onderdelen niet', () => {
  const vanSamen = lid(['voorbeeldstad', 'samen-lokaal'])
  assert.equal(magPartij(vanSamen, VOORBEELDSTAD, 'samen-lokaal'), true)
  assert.equal(magPartij(vanSamen, VOORBEELDSTAD, 'lokaal-belang'), false)
  assert.equal(magPartij(vanSamen, VOORBEELDSTAD, 'dorpspartij'), false)
})

test('een koppeling geldt alleen in haar eigen gemeente', () => {
  const elders = lid(['proefdorp', 'lokaal-belang'])
  assert.equal(magPartij(elders, VOORBEELDSTAD, 'lokaal-belang'), false)
  assert.equal(magPartij(elders, VOORBEELDSTAD, 'samen-lokaal'), false)
  // Waar de samenvoeging al een eigen lijst heeft, opent een onderdeel haar kaart ook.
  assert.equal(magPartij(elders, PROEFDORP, 'samen-lokaal'), true)
  assert.equal(magPartij(elders, PROEFDORP, 'oude-partij'), false)
  assert.equal(magPartij(elders, PROEFDORP, 'bestaat-niet'), false)
})

test('de eigen partij staat voorop, de samenvoeging via een onderdeel erachter', () => {
  assert.deepEqual(ids(partijenVoor(lid(['voorbeeldstad', 'dorpspartij']), VOORBEELDSTAD)), ['dorpspartij', 'samen-lokaal'])
  assert.deepEqual(ids(partijenVoor(lid(['voorbeeldstad', 'samen-lokaal']), VOORBEELDSTAD)), ['samen-lokaal'])
  assert.deepEqual(ids(partijenVoor(lid(['voorbeeldstad', 'lokaal-belang'], ['voorbeeldstad', 'oude-partij']), VOORBEELDSTAD)),
    ['lokaal-belang', 'oude-partij', 'samen-lokaal'])
  // De beheerder ziet alles met een kaart, in de volgorde van het manifest; partijen zonder kaart staan er nooit bij.
  assert.deepEqual(ids(partijenVoor({ ingelogd: true, beheerder: true }, VOORBEELDSTAD)), ['samen-lokaal', 'lokaal-belang', 'dorpspartij', 'oude-partij'])
  assert.deepEqual(partijenVoor({ ingelogd: false }, VOORBEELDSTAD), [])
  // Een koppeling aan een partij zonder kaart levert niets op om te tonen.
  assert.deepEqual(partijenVoor(lid(['voorbeeldstad', 'nieuw-links']), VOORBEELDSTAD), [])
  assert.deepEqual(ids(partijenVoor(lid(['proefdorp', 'dorpspartij']), PROEFDORP)), ['samen-lokaal'])
})

test('wat de api als meekomende kaart meldt is geen koppeling', () => {
  // Zo ziet /api/ik eruit voor een lid van Dorpspartij: de eigen koppeling, en de samenvoeging die daaruit volgt.
  const sessie: Sessie = {
    ingelogd: true,
    toegang: [
      { gemeente: 'voorbeeldstad', partij: 'dorpspartij', rol: 'partij_beheerder' },
      { gemeente: 'voorbeeldstad', partij: 'samen-lokaal', rol: 'partij_lid', viaOnderdelen: ['dorpspartij'] },
    ],
  }
  assert.equal(magPartij(sessie, VOORBEELDSTAD, 'samen-lokaal'), true)
  assert.equal(magPartij(sessie, VOORBEELDSTAD, 'lokaal-belang'), false)
  // De samenvoeging staat in het manifest voorop, maar komt mee en hoort dus achteraan.
  assert.deepEqual(ids(partijenVoor(sessie, VOORBEELDSTAD)), ['dorpspartij', 'samen-lokaal'])

  // Uit een meekomende kaart volgt zelf niets: geen tweede stap naar een samenvoeging waar zij een onderdeel van is.
  const gestapeld = {
    ...VOORBEELDSTAD,
    partijen: [...VOORBEELDSTAD.partijen, partij('groot-verbond', { GR2026: { nrs: [1, 2, 3], via: 'onderdelen' } },
      { onderdelen: ['samen-lokaal', 'oude-partij'], vooruitblik: true })],
  } as Manifest
  assert.equal(magPartij(sessie, gestapeld, 'groot-verbond'), false)
  assert.equal(magPartij(lid(['voorbeeldstad', 'samen-lokaal']), gestapeld, 'groot-verbond'), true)
})

test('een vooruitblik is de kaart van een samenvoeging die nog apart meedeed', () => {
  const zoek = (m: Manifest, id: string) => m.partijen.find((p) => p.id === id)!
  assert.equal(isVooruitblik(VOORBEELDSTAD, zoek(VOORBEELDSTAD, 'samen-lokaal')), true)
  assert.equal(isVooruitblik(VOORBEELDSTAD, zoek(VOORBEELDSTAD, 'lokaal-belang')), false)
  assert.equal(isVooruitblik(VOORBEELDSTAD, zoek(VOORBEELDSTAD, 'oud-verbond')), false)
  // Met een eigen lijst is het een gewone kaart.
  assert.equal(isVooruitblik(PROEFDORP, zoek(PROEFDORP, 'samen-lokaal')), false)
})
