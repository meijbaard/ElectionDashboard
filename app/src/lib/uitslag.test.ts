import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Landelijk, Manifest, Uitslag } from './soorten.ts'
import {
  afgerond, buurtcijfers, grootste, ontleed, samenhang, samenhangPerPaar, veranderingPerBuurt, landelijkeReeks, landelijkOverHeelNederland, lijstregels, opkomst, opkomstPerBuurt, raadEnKamer, reeks, standVanPartij, stemmenInBuurt,
  vergelijkbaarLandelijk, verschuiving, verschuivingsregel, vorigeVanSoort,
} from './uitslag.ts'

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

test('een reeks meldt welke onderdelen ontbraken', () => {
  // A-B in 2022 zonder B: de optelsom is die van A alleen.
  const zonderB = { ...partij('a-b'), lijsten: { GR2022: { nrs: [1], via: 'onderdelen' as const, ontbreekt: ['b'] }, GR2026: { nrs: [1] } } }
  const punten = reeks(manifest, { GR2022: gr2022, GR2026: gr2026 }, zonderB, [manifest.verkiezingen[0], manifest.verkiezingen[2]])
  assert.deepEqual(punten[0].ontbreekt, ['b'])
  assert.equal(punten[1].ontbreekt, undefined)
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

// --- Lokaal naast landelijk ---
// Verzonnen landelijke cijfers bij de verzonnen gemeente bovenaan: A en B deden
// bij de raad in 2022 in een deel van het land apart mee en elders al samen.
const lp = (stemmen: number, geldig: number, geldigWaar: number) => ({ stemmen, geldig_waar: geldigWaar, aandeel: stemmen / geldig, aandeel_waar: stemmen / geldigWaar })
const landelijk: Landelijk = {
  verkiezingen: {
    GR2022: { soort: 'GR', datum: '2022-03-16', bron: 'gemeenten', geldig: 1000, gemeenten: 10, partijen: { a: lp(60, 1000, 400), b: lp(90, 1000, 600), 'a-b': lp(20, 1000, 100) } },
    TK2023: { soort: 'TK', datum: '2023-11-22', bron: 'totaaltelling', geldig: 2000, gemeenten: 10, partijen: { 'a-b': lp(300, 2000, 2000) } },
    GR2026: { soort: 'GR', datum: '2026-03-18', bron: 'gemeenten', geldig: 1000, gemeenten: 10, partijen: { a: lp(30, 1000, 200), 'a-b': lp(150, 1000, 800) } },
  },
}
const partij = (id: string) => manifest.partijen.find((p) => p.id === id)!

test('landelijk: een gewone partij krijgt het aandeel waar ze meedeed', () => {
  assert.deepEqual(landelijkeReeks(landelijk, partij('a'), manifest.verkiezingen), [60 / 400, null, 30 / 200])
  assert.deepEqual(landelijkeReeks(landelijk, partij('b'), manifest.verkiezingen), [90 / 600, null, null])
  assert.equal(landelijkOverHeelNederland(partij('a')), false)
})

test('landelijk: bij de Staten ook het aandeel in de provincies waar de partij meedeed', () => {
  // A stond niet in elke provincie op het biljet: 40 van 800 waar ze meedeed, 40 van 1000 in heel Nederland.
  const staten: Landelijk = {
    verkiezingen: { PS2023: { soort: 'PS', datum: '2023-03-15', bron: 'totaaltelling', geldig: 1000, gemeenten: 10, partijen: { a: lp(40, 1000, 800) } } },
  }
  assert.deepEqual(landelijkeReeks(staten, partij('a'), [{ id: 'PS2023' }]), [40 / 800])
})

test('landelijk: een partij met onderdelen telt het aandeel in heel Nederland op', () => {
  const [gr2022, tk2023, gr2026] = landelijkeReeks(landelijk, partij('a-b'), manifest.verkiezingen)
  // 2022: de onderdelen apart en de gezamenlijke lijst waar die er al was, elk over heel Nederland.
  assert.ok(Math.abs(gr2022! - (60 + 90 + 20) / 1000) < 1e-12)
  // Niet 60/400 + 90/600 + 20/100: dan telt het dezelfde gemeenten dubbel.
  assert.equal(tk2023, 300 / 2000)
  assert.ok(Math.abs(gr2026! - (30 + 150) / 1000) < 1e-12)
  assert.equal(landelijkOverHeelNederland(partij('a-b')), true)
})

test('landelijk: lokale partijen en een ontbrekend bestand geven niets', () => {
  assert.deepEqual(landelijkeReeks(landelijk, partij('c'), manifest.verkiezingen), [null, null, null])
  assert.deepEqual(landelijkeReeks(null, partij('a'), manifest.verkiezingen), [null, null, null])
  // Een verkiezing die (nog) niet in landelijk.json staat.
  assert.deepEqual(landelijkeReeks(landelijk, partij('a'), [{ id: 'TK2099' }]), [null])
})

test('verschuiving: verwacht volgt de landelijke groeifactor, niet de landelijke punten', () => {
  // Hier van 10% naar 14%, landelijk van 20% naar 30%: landelijk ×1,5, dus hier 15% verwacht.
  const v = verschuiving(0.10, 0.14, 0.20, 0.30)!
  assert.ok(Math.abs(v.hier - 4) < 1e-9)
  assert.ok(Math.abs(v.landelijk - 10) < 1e-9)
  assert.ok(Math.abs(v.verwacht - 0.15) < 1e-12)
  assert.ok(Math.abs(v.afwijking - -1) < 1e-9)
  // Hier precies de landelijke lijn: afwijking nul.
  assert.ok(Math.abs(verschuiving(0.08, 0.04, 0.2, 0.1)!.afwijking) < 1e-9)
})

test('verschuiving: zonder alle vier de aandelen, of zonder landelijk vertrekpunt, niets', () => {
  assert.equal(verschuiving(null, 0.1, 0.1, 0.1), null)
  assert.equal(verschuiving(0.1, null, 0.1, 0.1), null)
  assert.equal(verschuiving(0.1, 0.1, null, 0.1), null)
  assert.equal(verschuiving(0.1, 0.1, 0.1, null), null)
  assert.equal(verschuiving(0.1, 0.1, 0, 0.1), null)
})

// --- Selectie-effect bij raadsverkiezingen ---
// GroenLinks had bij de raad in 2022 in 175 gemeenten een eigen lijst en in 2026
// in 22: het 'aandeel waar ze meedeed' gaat dan over andere gemeenten.
const raadstelling = (gemeenten: Record<string, number>, bron: 'gemeenten' | 'totaaltelling' = 'gemeenten') => ({
  soort: 'GR' as const, datum: '', bron, geldig: 1000, gemeenten: 300,
  partijen: Object.fromEntries(Object.entries(gemeenten).map(([id, n]) => [id, { ...lp(100, 1000, 500), gemeenten: n }])),
})
const selectie: Landelijk = {
  verkiezingen: { GR2022: raadstelling({ a: 175, b: 314, 'a-b': 49 }), GR2026: raadstelling({ a: 22, b: 317, 'a-b': 241 }) },
}

test('landelijk vergelijkbaar: niet als de partij de ene keer in minder dan de helft zoveel gemeenten meedeed', () => {
  assert.equal(vergelijkbaarLandelijk(selectie, partij('a'), 'GR2022', 'GR2026'), false)
  assert.equal(vergelijkbaarLandelijk(selectie, partij('a'), 'GR2026', 'GR2022'), false)
  assert.equal(vergelijkbaarLandelijk(selectie, partij('b'), 'GR2022', 'GR2026'), true)
  // Een partij met onderdelen rekent over heel Nederland: daar speelt het niet.
  assert.equal(vergelijkbaarLandelijk(selectie, partij('a-b'), 'GR2022', 'GR2026'), true)
  // Precies de helft mag nog.
  const helft: Landelijk = { verkiezingen: { GR2022: raadstelling({ a: 100 }), GR2026: raadstelling({ a: 50 }) } }
  assert.equal(vergelijkbaarLandelijk(helft, partij('a'), 'GR2022', 'GR2026'), true)
  const net: Landelijk = { verkiezingen: { GR2022: raadstelling({ a: 100 }), GR2026: raadstelling({ a: 49 }) } }
  assert.equal(vergelijkbaarLandelijk(net, partij('a'), 'GR2022', 'GR2026'), false)
  // Geen optelsom van gemeenten (Kamer, Staten, Europa), geen bestand of geen partij: niets dat het tegenhoudt.
  const totaal: Landelijk = { verkiezingen: { GR2022: raadstelling({ a: 175 }, 'totaaltelling'), GR2026: raadstelling({ a: 22 }) } }
  assert.equal(vergelijkbaarLandelijk(totaal, partij('a'), 'GR2022', 'GR2026'), true)
  assert.equal(vergelijkbaarLandelijk(null, partij('a'), 'GR2022', 'GR2026'), true)
  assert.equal(vergelijkbaarLandelijk(selectie, partij('c'), 'GR2022', 'GR2026'), true)
})

const punt = (id: string, aandeel: number | null, extra: { via?: 'gezamenlijk' | 'onderdelen'; ontbreekt?: string[] } = {}) => ({
  verkiezing: manifest.verkiezingen.find((v) => v.id === id)!, aandeel, stemmen: aandeel === null ? null : 1, ...extra,
})

test('verschuivingsregel: gewoon de beweging hier naast de landelijke', () => {
  const r = verschuivingsregel(selectie, partij('b'), punt('GR2022', 0.10), punt('GR2026', 0.14), 0.20, 0.30)!
  assert.ok(Math.abs(r.hier - 4) < 1e-9)
  assert.ok(Math.abs(r.landelijk!.verwacht - 0.15) < 1e-12)
  assert.equal(r.deelname, undefined)
  // Geen landelijk cijfer: geen regel, zoals voorheen.
  assert.equal(verschuivingsregel(selectie, partij('b'), punt('GR2022', 0.10), punt('GR2026', 0.14), null, 0.30), null)
})

test('verschuivingsregel: bij een selectie-effect het verschil hier, maar zonder landelijke vergelijking', () => {
  const r = verschuivingsregel(selectie, partij('a'), punt('GR2022', 0.10), punt('GR2026', 0.14), 0.11, 0.14)!
  assert.equal(r.landelijk, null)
  assert.deepEqual(r.deelname, { toen: 175, nu: 22 })
  assert.ok(Math.abs(r.hier - 4) < 1e-9)
  // Ook zonder landelijke aandelen blijft de regel staan: het ligt aan de vergelijking, niet aan de cijfers.
  assert.equal(verschuivingsregel(selectie, partij('a'), punt('GR2022', 0.10), punt('GR2026', 0.14), null, null)!.landelijk, null)
})

test('verschuivingsregel: een gezamenlijke lijst of een ontbrekend onderdeel valt af', () => {
  const ab = partij('a-b')
  assert.equal(verschuivingsregel(selectie, ab, punt('GR2022', 0.10, { via: 'gezamenlijk' }), punt('GR2026', 0.14), 0.1, 0.2), null)
  assert.equal(verschuivingsregel(selectie, ab, punt('GR2022', 0.10), punt('GR2026', 0.14, { via: 'gezamenlijk' }), 0.1, 0.2), null)
  // Zoals christenunie-sgp in Baarn: de SGP deed bij de raad niet mee, de optelsom is die van de ChristenUnie alleen.
  assert.equal(verschuivingsregel(selectie, ab, punt('GR2022', 0.10, { via: 'onderdelen', ontbreekt: ['b'] }), punt('GR2026', 0.14), 0.1, 0.2), null)
  assert.equal(verschuivingsregel(selectie, ab, punt('GR2022', 0.10), punt('GR2026', 0.14, { via: 'onderdelen', ontbreekt: ['b'] }), 0.1, 0.2), null)
  // De optelsom van alle onderdelen is wel zuiver.
  assert.ok(verschuivingsregel(selectie, ab, punt('GR2022', 0.10, { via: 'onderdelen' }), punt('GR2026', 0.14), 0.1, 0.2)?.landelijk)
  // Niet meegedaan: geen regel.
  assert.equal(verschuivingsregel(selectie, ab, punt('GR2022', null), punt('GR2026', 0.14), 0.1, 0.2), null)
})

// --- Schommelingen uitsplitsen ---

test('ontleed: opkomst- en aandeeleffect tellen op tot het verschil', () => {
  // 200 van 1000 (20%) naar 180 van 1200 (15%): meer stemmers, kleiner aandeel.
  const o = ontleed({ stemmen: 200, geldig: 1000 }, { stemmen: 180, geldig: 1200 })
  assert.equal(o.verschil, -20)
  // Bij 20% van 200 stemmers meer had de partij er 40 bij gekregen.
  assert.equal(o.opkomsteffect, 40)
  // Vijf punt minder over 1200 stemmers: 60 kwijt.
  assert.ok(Math.abs(o.aandeeleffect - -60) < 1e-9)
  assert.ok(Math.abs(o.opkomsteffect + o.aandeeleffect - o.verschil) < 1e-9)
})

test('ontleed: de som klopt ook met lastige breuken, en na afronden', () => {
  const gevallen: [number, number, number, number][] = [[1, 3, 2, 7], [123, 457, 98, 389], [5, 11, 5, 13], [0, 9, 4, 9], [7, 7, 0, 5], [333, 1001, 334, 999]]
  for (const [s1, g1, s2, g2] of gevallen) {
    const o = ontleed({ stemmen: s1, geldig: g1 }, { stemmen: s2, geldig: g2 })
    assert.ok(Math.abs(o.opkomsteffect + o.aandeeleffect - o.verschil) < 1e-9, `${s1}/${g1} -> ${s2}/${g2}`)
    const r = afgerond(o)
    assert.equal(r.opkomsteffect + r.aandeeleffect, r.verschil)
    assert.ok(Number.isInteger(r.opkomsteffect) && Number.isInteger(r.aandeeleffect))
    // Afronden verschuift een effect hoogstens één stem ten opzichte van het onafgeronde.
    assert.ok(Math.abs(r.aandeeleffect - o.aandeeleffect) <= 1)
  }
})

test('afgerond: los afronden zou er één naast zitten, dit niet', () => {
  // 0,5 + 0,5 = 1: los afgerond 1 + 1 = 2.
  const r = afgerond({ verschil: 1, opkomsteffect: 0.5, aandeeleffect: 0.5 })
  assert.deepEqual(r, { verschil: 1, opkomsteffect: 1, aandeeleffect: 0 })
})

test('ontleed: zonder geldige stemmen geen NaN, en de som klopt nog', () => {
  const nieuw = ontleed({ stemmen: 0, geldig: 0 }, { stemmen: 30, geldig: 300 })
  assert.deepEqual(nieuw, { verschil: 30, opkomsteffect: 0, aandeeleffect: 30 })
  const weg = ontleed({ stemmen: 30, geldig: 300 }, { stemmen: 0, geldig: 0 })
  assert.equal(weg.verschil, -30)
  assert.equal(weg.opkomsteffect, -30)
  assert.equal(weg.aandeeleffect + 0, 0)
  assert.deepEqual(ontleed({ stemmen: 0, geldig: 0 }, { stemmen: 0, geldig: 0 }), { verschil: 0, opkomsteffect: 0, aandeeleffect: 0 })
})

test('samenhang: Pearson r, en niets bij te weinig of geen spreiding', () => {
  assert.equal(samenhang([1, 2, 3], [2, 4, 6]), 1)
  assert.equal(samenhang([1, 2, 3], [3, 2, 1]), -1)
  // Met de hand: x = 1..5, y = 2,1,4,3,5 geeft r = 0,8.
  assert.ok(Math.abs(samenhang([1, 2, 3, 4, 5], [2, 1, 4, 3, 5])! - 0.8) < 1e-12)
  assert.equal(samenhang([1], [1]), null)
  assert.equal(samenhang([2, 2, 2], [1, 2, 3]), null)
})

test('samenhang: gaat over boven of onder het eigen gemiddelde, niet over winst of verlies', () => {
  // Beide partijen verloren in elke buurt, toch r = −1: waar de een het minst verloor
  // (beter dan haar gemiddelde), verloor de ander het meest (slechter dan het hare).
  assert.equal(samenhang([-1, -2, -3], [-6, -5, -4]), -1)
  // En twee partijen die tegengesteld wonnen en verloren, kunnen r = +1 hebben.
  assert.equal(samenhang([1, 2, 3], [-3, -2, -1]), 1)
})

// Een derde verzonnen gemeente met buurten: A won waar B verloor.
const wijkdorp = {
  telt_mee_in_buurt: ['vast'],
  buurten: ['BU1', 'BU2', 'BU3', 'BU4', 'BU5'].map((code) => ({ code, naam: `Buurt ${code.slice(2)}` })),
  verkiezingen: [],
  partijen: [
    { id: 'a', naam: 'A', kort: 'A', kleur: '#111111', soort: 'lokaal', lijsten: { T: { nrs: [1] }, N: { nrs: [1] } } },
    { id: 'b', naam: 'B', kort: 'B', kleur: '#222222', soort: 'lokaal', lijsten: { T: { nrs: [2] }, N: { nrs: [2] } } },
    { id: 'c', naam: 'C', kort: 'C', kleur: '#333333', soort: 'landelijk', lijsten: { T: { nrs: [3] }, N: { nrs: [3], via: 'gezamenlijk' } } },
  ],
} as unknown as Manifest
const drie = (stembureaus: ReturnType<typeof bureau>[], buurt_stemt_in?: Record<string, string>): Uitslag => {
  const som = (k: number) => stembureaus.reduce((s, b) => s + b.stemmen[k], 0)
  const lijsten = [1, 2, 3].map((nr) => ({ nr, naam: String(nr), partij: ['a', 'b', 'c'][nr - 1], stemmen: som(nr - 1) }))
  return { kiesgerechtigden: null, geldig: lijsten.reduce((s, l) => s + l.stemmen, 0), blanco: 0, ongeldig: 0, lijsten, stembureaus, buurt_stemt_in }
}
const toenW = drie([
  bureau('t1', 'vast', 'BU1', [50, 50, 0]),
  bureau('t2', 'vast', 'BU2', [40, 60, 0]),
  bureau('t3', 'vast', 'BU3', [30, 70, 0]),
  bureau('t4', 'vast', 'BU4', [50, 50, 0]),
  bureau('t5', 'station', null, [100, 0, 0]),
], { BU5: 'BU1' })
const nuW = drie([
  bureau('n1', 'vast', 'BU1', [60, 40, 0]),
  bureau('n2', 'vast', 'BU2', [40, 60, 0]),
  bureau('n3', 'vast', 'BU3', [45, 55, 0]),
  // BU4 kreeg er een stembureau bij: niet te vergelijken.
  bureau('n4', 'vast', 'BU4', [50, 50, 0]), bureau('n4b', 'vast', 'BU4', [20, 20, 0]),
  // BU5 kreeg een eigen stembureau; toen leende ze de cijfers van BU1.
  bureau('n5', 'vast', 'BU5', [10, 10, 0]),
])

test('verandering per buurt: alleen vergelijkbare buurten, alleen zuivere partijen', () => {
  const v = veranderingPerBuurt(wijkdorp, wijkdorp.partijen, { id: 'T', uitslag: toenW }, { id: 'N', uitslag: nuW })
  // C stond nu op een gezamenlijke lijst: valt af.
  assert.deepEqual(v.partijen.map((p) => p.id), ['a', 'b'])
  const per = new Map(v.buurten.map((b) => [b.buurt, b]))
  assert.equal(per.get('BU1')!.waaromNiet, null)
  assert.ok(Math.abs(per.get('BU1')!.verandering.a - 10) < 1e-9)
  assert.ok(Math.abs(per.get('BU1')!.verandering.b - -10) < 1e-9)
  assert.ok(Math.abs(per.get('BU3')!.verandering.a - 15) < 1e-9)
  assert.equal(per.get('BU4')!.waaromNiet, 'ander-aantal')
  assert.deepEqual(per.get('BU4')!.stembureaus, { toen: 1, nu: 2 })
  assert.deepEqual(per.get('BU4')!.verandering, {})
  // Geleende cijfers zijn geen eigen stembureau.
  assert.equal(per.get('BU5')!.waaromNiet, 'geen-stembureau-toen')
  assert.deepEqual(v.buurten.map((b) => b.buurt), ['BU1', 'BU2', 'BU3', 'BU4', 'BU5'])
  // De gemeente telt het station wel mee: A van 270 van 500 naar 225 van 460.
  assert.ok(Math.abs(v.gemeente.a - (225 / 460 - 270 / 500) * 100) < 1e-9)
})

test('verandering per buurt: de buurten samen tellen hetzelfde als de buurtcijfers', () => {
  const v = veranderingPerBuurt(wijkdorp, wijkdorp.partijen, { id: 'T', uitslag: toenW }, { id: 'N', uitslag: nuW })
  // Alleen BU1, BU2 en BU3 zijn vergelijkbaar. A: 120 van 300 toen, 145 van 300 nu.
  // Geen station (dat alleen toen stemde), niet BU4 met haar extra stembureau, niet BU5.
  assert.ok(Math.abs(v.buurtenSamen!.a - (145 / 300 - 120 / 300) * 100) < 1e-9)
  assert.ok(Math.abs(v.buurtenSamen!.b - (155 / 300 - 180 / 300) * 100) < 1e-9)
  // De hele gemeente zegt hier iets anders: daar telt het station mee, en verliest A.
  assert.ok(v.gemeente.a < 0 && v.buurtenSamen!.a > 0)
  // Alleen partijen die meetellen.
  assert.deepEqual(Object.keys(v.buurtenSamen!), ['a', 'b'])
})

test('verandering per buurt: zonder vergelijkbare buurt geen buurten samen', () => {
  // Toen alleen het station: geen buurt had beide keren een eigen stembureau.
  const alleenStation = drie([bureau('t5', 'station', null, [100, 50, 0])])
  const v = veranderingPerBuurt(wijkdorp, wijkdorp.partijen, { id: 'T', uitslag: alleenStation }, { id: 'N', uitslag: nuW })
  assert.equal(v.buurtenSamen, null)
  assert.ok(v.buurten.every((b) => b.waaromNiet === 'geen-stembureau-toen'))
})

test('samenhang per paar: over de vergelijkbare buurten', () => {
  const v = veranderingPerBuurt(wijkdorp, wijkdorp.partijen, { id: 'T', uitslag: toenW }, { id: 'N', uitslag: nuW })
  const paren = samenhangPerPaar(v)
  assert.equal(paren.length, 1)
  // Met twee partijen is wat de een wint wat de ander verliest: precies tegengesteld.
  assert.equal(paren[0].a.id, 'a')
  assert.ok(Math.abs(paren[0].r! - -1) < 1e-12)
})
