// Voorkeurstemmen: welke verkiezing en lijst de pagina toont, en de stemmen
// van één kandidaat per buurt en per stembureau. Pure functies van de data,
// zodat ze te toetsen zijn.

import type { Kandidaat, Kandidatenlijst, Uitslag, VerkiezingRegel } from './soorten.ts'

/** De verkiezingen waarvoor er stemmen per kandidaat zijn, van oud naar nieuw. */
export function metKandidaten(verkiezingen: VerkiezingRegel[]): VerkiezingRegel[] {
  return verkiezingen.filter((v) => v.kandidaten === true)
}

/**
 * De verkiezing die de pagina toont: de gekozen verkiezing als daar stemmen
 * per kandidaat van zijn, anders de laatste waarvoor dat zo is. Wie vanaf een
 * Kamerverkiezing naar deze pagina komt, ziet dus de laatste raadsverkiezing.
 */
export function kiesVerkiezing(verkiezingen: VerkiezingRegel[], gekozen: string | null | undefined): VerkiezingRegel | null {
  const keuzes = metKandidaten(verkiezingen)
  return keuzes.find((v) => v.id === gekozen) ?? keuzes[keuzes.length - 1] ?? null
}

/**
 * De partij waarmee een lijst in het adres staat (?partij=), of null als de
 * partij deze lijst niet aanwijst: de lijst hoort bij geen partij, of een
 * eerdere lijst van dezelfde verkiezing hoort bij dezelfde partij.
 */
export function partijVoorAdres(lijsten: Kandidatenlijst[], lijst: Kandidatenlijst): string | null {
  if (!lijst.partij) return null
  return lijsten.find((l) => l.partij === lijst.partij)?.nr === lijst.nr ? lijst.partij : null
}

/**
 * De gekozen lijst. `nr` is een keuze op lijstnummer, voor een lijst die niet
 * met een partij aan te wijzen is; die gaat voor. Anders de lijst van de
 * partij uit het adres. Zonder keuze, of met een partij die bij deze
 * verkiezing geen lijst had: de eerste lijst.
 */
export function kiesLijst(lijsten: Kandidatenlijst[], partij: string | null | undefined, nr?: number | null): Kandidatenlijst | null {
  const opNummer = nr === null || nr === undefined ? undefined : lijsten.find((l) => l.nr === nr)
  const opPartij = partij ? lijsten.find((l) => l.partij === partij) : undefined
  return opNummer ?? opPartij ?? lijsten[0] ?? null
}

/**
 * Wat er bij een kandidaat staat. `plek` is de plaats op de lijst (vanaf 1).
 * Zonder bevestiging uit de officiële uitslag (`heeftGekozenen`) noemen we
 * niemand gekozen: dan blijft alleen over of de voorkeurdrempel gehaald is.
 */
export function status(kandidaat: Pick<Kandidaat, 'gekozen' | 'met_voorkeur' | 'drempel_gehaald'>, plek: number, zetels: number, heeftGekozenen: boolean): string {
  if (heeftGekozenen && kandidaat.gekozen) {
    // Wie lager stond dan de lijst zetels kreeg, is alleen door voorkeurstemmen in de raad gekomen.
    if (plek > zetels) return 'gekozen, de lijstvolgorde doorbroken'
    return kandidaat.met_voorkeur ? 'gekozen met voorkeurstemmen' : 'gekozen op lijstvolgorde'
  }
  return kandidaat.drempel_gehaald ? 'voorkeurdrempel gehaald' : ''
}

/** De kolom van een lijst in de tellingen per stembureau, of -1 als de uitslag de lijst niet kent. */
const kolomVan = (uitslag: Uitslag, lijst: Kandidatenlijst) => uitslag.lijsten.findIndex((l) => l.nr === lijst.nr)

export interface Buurtregel {
  buurt: string
  /** Stemmen op de kandidaat en op de hele lijst in deze buurt. */
  eigen: number
  lijst: number
  /** Aandeel van de kandidaat binnen de lijst; null als de lijst hier geen stemmen kreeg. */
  aandeel: number | null
  /** Het aantal stemmen dat de kandidaat hier zou hebben met zijn gemiddelde aandeel in de gemeente. */
  verwacht: number
  /** Verschil met dat gemiddelde aandeel, in procentpunten. */
  punten: number | null
}

/**
 * De kandidaat per buurt, naast de lijst als geheel, van de grootste
 * voorsprong op het gemiddelde naar de grootste achterstand. Net als bij de
 * uitslag per buurt tellen alleen gewone stembureaus mee: een station of
 * briefstembureau trekt kiezers uit de hele gemeente.
 */
export function kandidaatPerBuurt(kandidaat: Kandidaat, lijst: Kandidatenlijst, uitslag: Uitslag, teltMeeInBuurt: string[]): Buurtregel[] {
  const kolom = kolomVan(uitslag, lijst)
  const teltMee = new Set(teltMeeInBuurt)
  const som = new Map<string, { eigen: number; lijst: number }>()
  uitslag.stembureaus.forEach((bureau, i) => {
    if (!bureau.buurt || !teltMee.has(bureau.soort)) return
    const rij = som.get(bureau.buurt) ?? { eigen: 0, lijst: 0 }
    rij.eigen += kandidaat.per_bureau[i] ?? 0
    rij.lijst += bureau.stemmen[kolom] ?? 0
    som.set(bureau.buurt, rij)
  })
  const gemiddeld = lijst.stemmen ? kandidaat.stemmen / lijst.stemmen : 0
  return [...som].map(([buurt, rij]) => {
    const aandeel = rij.lijst ? rij.eigen / rij.lijst : null
    return { buurt, ...rij, aandeel, verwacht: rij.lijst * gemiddeld, punten: aandeel === null ? null : (aandeel - gemiddeld) * 100 }
  }).sort((a, b) => (b.punten ?? -Infinity) - (a.punten ?? -Infinity))
}

export interface Bureauregel {
  id: string
  naam: string
  soort: string
  buurt: string | null
  eigen: number
  lijst: number
  aandeel: number | null
}

/** De kandidaat per stembureau, in de volgorde van de uitslag. Hier staan alle stembureaus, ook die niet in een buurt meetellen. */
export function kandidaatPerBureau(kandidaat: Kandidaat, lijst: Kandidatenlijst, uitslag: Uitslag): Bureauregel[] {
  const kolom = kolomVan(uitslag, lijst)
  return uitslag.stembureaus.map((bureau, i) => {
    const eigen = kandidaat.per_bureau[i] ?? 0
    const vanLijst = bureau.stemmen[kolom] ?? 0
    return { id: bureau.id, naam: bureau.naam, soort: bureau.soort, buurt: bureau.buurt, eigen, lijst: vanLijst, aandeel: vanLijst ? eigen / vanLijst : null }
  })
}
