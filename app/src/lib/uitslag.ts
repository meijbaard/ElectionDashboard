// Rekenen met uitslagen: opkomst, vergelijken door de jaren, cijfers per buurt.
// Alles hier is een pure functie van de data, zodat het te toetsen is.

import type { Manifest, Partij, Stembureau, Uitslag, VerkiezingRegel, VerwanteLijsten } from './soorten.ts'

export function uitgebracht(uitslag: Pick<Uitslag, 'geldig' | 'blanco' | 'ongeldig'>): number {
  return uitslag.geldig + uitslag.blanco + uitslag.ongeldig
}

/** Opkomst als fractie, of null als het aantal kiesgerechtigden ontbreekt. */
export function opkomst(uitslag: Uitslag): number | null {
  return uitslag.kiesgerechtigden ? uitgebracht(uitslag) / uitslag.kiesgerechtigden : null
}

/** De vorige verkiezing van dezelfde soort (GR met GR, TK met TK). */
export function vorigeVanSoort(verkiezingen: VerkiezingRegel[], id: string): VerkiezingRegel | null {
  const huidige = verkiezingen.find((v) => v.id === id)
  if (!huidige) return null
  const eerder = verkiezingen.filter((v) => v.soort === huidige.soort && v.datum < huidige.datum)
  return eerder.length ? eerder.reduce((a, b) => (a.datum > b.datum ? a : b)) : null
}

export interface Partijstand {
  stemmen: number
  /** Hoe de stemmen bij de partij horen als ze niet zelf op het biljet stond. */
  via?: VerwanteLijsten['via']
  ontbreekt?: string[]
}

/**
 * De stemmen van een partij in een verkiezing, ook als ze toen onder een
 * andere vlag meedeed. `telling` is een rij stemmen op lijstvolgorde: het
 * gemeentetotaal, één stembureau of een optelsom van stembureaus.
 */
export function standVanPartij(partij: Partij, verkiezing: string, uitslag: Uitslag, telling?: number[]): Partijstand | null {
  const ingang = partij.lijsten[verkiezing]
  if (!ingang) return null
  let stemmen = 0
  uitslag.lijsten.forEach((lijst, kolom) => {
    if (ingang.nrs.includes(lijst.nr)) stemmen += telling ? telling[kolom] : lijst.stemmen
  })
  return { stemmen, via: ingang.via, ontbreekt: ingang.ontbreekt }
}

export interface Lijstregel {
  nr: number
  naam: string
  partij: Partij
  stemmen: number
  aandeel: number
  zetels?: number
  /** Verschil in procentpunten met de vorige verkiezing van dezelfde soort. */
  verschil: number | null
  vorigeVia?: VerwanteLijsten['via']
  nieuw: boolean
}

/** De lijsten van één verkiezing, met aandeel en verschil met de vorige keer. */
export function lijstregels(
  manifest: Manifest,
  uitslag: Uitslag,
  vorige?: { id: string; uitslag: Uitslag } | null,
): Lijstregel[] {
  const partijen = new Map(manifest.partijen.map((p) => [p.id, p]))
  return uitslag.lijsten.map((lijst) => {
    const partij = partijen.get(lijst.partij)!
    const aandeel = uitslag.geldig ? lijst.stemmen / uitslag.geldig : 0
    let verschil: number | null = null
    let vorigeVia: VerwanteLijsten['via']
    let nieuw = false
    if (vorige) {
      const stand = standVanPartij(partij, vorige.id, vorige.uitslag)
      if (stand && vorige.uitslag.geldig) {
        verschil = (aandeel - stand.stemmen / vorige.uitslag.geldig) * 100
        vorigeVia = stand.via
      } else {
        nieuw = true
      }
    }
    return { nr: lijst.nr, naam: lijst.naam, partij, stemmen: lijst.stemmen, aandeel, zetels: lijst.zetels, verschil, vorigeVia, nieuw }
  })
}

export interface Buurtcijfer {
  buurt: string
  geldig: number
  stemmen: number[] // op lijstvolgorde
  stembureaus: Stembureau[]
  /** Gevuld als de buurt geen eigen stembureau heeft: de buurt waar vermoedelijk gestemd is. */
  viaBuurt?: string
}

/**
 * De uitslag per buurt: de optelsom van de gewone stembureaus die er staan.
 * Stations, bijzondere stembureaus en vervroegd stemmen tellen niet mee,
 * omdat hun kiezers uit de hele gemeente komen.
 *
 * Een buurt zonder stembureau krijgt de cijfers van de buurt waar het
 * dichtstbijzijnde stembureau staat, gemarkeerd met `viaBuurt`. Wie
 * stemmen optelt moet die buurten overslaan, anders telt hij dubbel.
 */
export function buurtcijfers(manifest: Manifest, uitslag: Uitslag): Map<string, Buurtcijfer> {
  const teltMee = new Set(manifest.telt_mee_in_buurt)
  const cijfers = new Map<string, Buurtcijfer>()
  for (const bureau of uitslag.stembureaus) {
    if (!bureau.buurt || !teltMee.has(bureau.soort)) continue
    let cijfer = cijfers.get(bureau.buurt)
    if (!cijfer) {
      cijfer = { buurt: bureau.buurt, geldig: 0, stemmen: new Array(uitslag.lijsten.length).fill(0), stembureaus: [] }
      cijfers.set(bureau.buurt, cijfer)
    }
    cijfer.geldig += bureau.geldig
    bureau.stemmen.forEach((s, i) => { cijfer.stemmen[i] += s })
    cijfer.stembureaus.push(bureau)
  }
  for (const [buurt, anker] of Object.entries(uitslag.buurt_stemt_in ?? {})) {
    const bron = cijfers.get(anker)
    if (bron && !cijfers.has(buurt)) cijfers.set(buurt, { ...bron, buurt, viaBuurt: anker })
  }
  return cijfers
}

/** De lijst met de meeste stemmen in een telling (kolomnummer), of -1 bij geen stemmen. */
export function grootste(stemmen: number[]): number {
  let beste = -1
  stemmen.forEach((s, i) => { if (s > 0 && (beste < 0 || s > stemmen[beste])) beste = i })
  return beste
}

/** Aandeel van een partij in een telling, als fractie; null als de partij niet meedeed. */
export function aandeelVanPartij(partij: Partij, verkiezing: string, uitslag: Uitslag, telling: number[], geldig: number): number | null {
  const stand = standVanPartij(partij, verkiezing, uitslag, telling)
  return stand && geldig > 0 ? stand.stemmen / geldig : null
}

export interface Reekspunt {
  verkiezing: VerkiezingRegel
  aandeel: number | null
  stemmen: number | null
  via?: VerwanteLijsten['via']
}

/** Het aandeel van een partij door de jaren, in de hele gemeente of in één buurt. */
export function reeks(
  manifest: Manifest,
  uitslagen: Record<string, Uitslag>,
  partij: Partij,
  verkiezingen: VerkiezingRegel[],
  buurt?: string,
): Reekspunt[] {
  return verkiezingen.map((verkiezing) => {
    const uitslag = uitslagen[verkiezing.id]
    let telling: number[] | undefined
    let geldig = uitslag.geldig
    if (buurt) {
      const cijfer = buurtcijfers(manifest, uitslag).get(buurt)
      if (!cijfer) return { verkiezing, aandeel: null, stemmen: null }
      telling = cijfer.stemmen
      geldig = cijfer.geldig
    }
    const stand = standVanPartij(partij, verkiezing.id, uitslag, telling)
    if (!stand || !geldig) return { verkiezing, aandeel: null, stemmen: null }
    return { verkiezing, aandeel: stand.stemmen / geldig, stemmen: stand.stemmen, via: stand.via }
  })
}

/** Partijen op volgorde van hun grootste aandeel in de gegeven verkiezingen. */
export function partijenOpGrootte(manifest: Manifest, uitslagen: Record<string, Uitslag>, verkiezingen: VerkiezingRegel[]): Partij[] {
  const hoogste = new Map<string, number>()
  for (const verkiezing of verkiezingen) {
    const uitslag = uitslagen[verkiezing.id]
    for (const lijst of uitslag.lijsten) {
      const aandeel = uitslag.geldig ? lijst.stemmen / uitslag.geldig : 0
      hoogste.set(lijst.partij, Math.max(hoogste.get(lijst.partij) ?? 0, aandeel))
    }
  }
  return manifest.partijen
    .filter((p) => hoogste.has(p.id))
    .sort((a, b) => (hoogste.get(b.id) ?? 0) - (hoogste.get(a.id) ?? 0))
}
