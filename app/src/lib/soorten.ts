// De vorm van de data die de pijplijn schrijft (zie pijplijn/bouwen.py).

export type Soort = 'TK' | 'GR' | 'PS' | 'EP'
export type Punt = [number, number] // [lengte, breedte]

export interface GemeenteIngang {
  code: string
  slug: string
  naam: string
  inwoners: number | null
  zetels: number | null
  verkiezingen: string[]
}

export interface VerkiezingRegel {
  id: string
  soort: Soort
  datum: string
  naam: string
  stembureaus: number
  zetels?: number
  stelsel?: Stelsel
}

export type Stelsel = 'gemiddelden' | 'overschotten'

export interface VerwanteLijsten {
  nrs: number[]
  via?: 'onderdelen' | 'gezamenlijk'
  ontbreekt?: string[]
}

export interface Partij {
  id: string
  naam: string
  kort: string
  kleur: string
  soort: 'landelijk' | 'lokaal' | 'overig'
  onderdelen?: string[]
  schrijfwijzen?: string[]
  lijsten: Record<string, VerwanteLijsten>
}

export interface Buurt {
  code: string
  naam: string
  wijk: string
  midden: Punt | null
}

export interface Locatie {
  postcode: string
  punt: Punt | null
  buurt: string | null
  namen: string[]
  verkiezingen: string[]
}

export interface Manifest {
  code: string
  slug: string
  naam: string
  gebiedsjaar: number
  inwoners: number | null
  verkiezingen: VerkiezingRegel[]
  partijen: Partij[]
  wijken: { code: string; naam: string }[]
  buurten: Buurt[]
  soorten_stembureau: Record<string, string>
  telt_mee_in_buurt: string[]
  dekking: {
    verkiezingen_zonder_telling: string[]
    stembureaus_zonder_buurt: { verkiezing: string; stembureau: string; postcode: string | null; reden: string }[]
    postcode_uit_ander_jaar: { verkiezing: string; stembureau: string; postcode: string }[]
    buurten_zonder_stembureau: { verkiezing: string | null; buurten: string[] }
    locaties: Locatie[]
  }
}

export interface Lijst {
  nr: number
  naam: string
  partij: string
  stemmen: number
  zetels?: number
  kandidaten?: number
}

export interface Stembureau {
  id: string
  naam: string
  soort: string
  postcode: string | null
  punt: Punt | null
  buurt: string | null
  wijk: string | null
  geldig: number
  blanco: number
  ongeldig: number
  stemmen: number[] // op de volgorde van `lijsten`
  postcode_afgeleid?: boolean
}

export interface Aantekening {
  soort: string
  tekst: string
}

export interface Zetelblok {
  aantal: number
  stelsel: Stelsel
  kiesdeler: number
  officieel: boolean
  combinaties?: number[][]
  uitgeput?: number[]
  berekend?: Record<string, number>
  afwijking?: 'loting' | 'onverklaard'
}

export interface Uitslag {
  kiesgerechtigden: number | null
  geldig: number
  blanco: number
  ongeldig: number
  volmachten?: number
  lijsten: Lijst[]
  stembureaus: Stembureau[]
  buurt_stemt_in?: Record<string, string>
  zetels?: Zetelblok
  aantekeningen?: Aantekening[]
}

export interface Uitslagen {
  gemeente: string
  verkiezingen: Record<string, Uitslag>
}

export interface Indicator {
  id: string
  groep: string
  naam: string
  eenheid: string
  jaar: number
  toelichting?: string
}

export interface Wijkprofiel {
  gemeente: string
  gebiedsjaar: number
  bron: { naam: string; licentie: string; tabellen: { id: string; jaar: number; url: string }[] }
  groepen: { id: string; naam: string }[]
  indicatoren: Indicator[]
  gebieden: Record<string, Record<string, number>>
}

export interface Bron {
  id: string
  naam: string
  houder: string
  url: string
  licentie: string
  omschrijving: string
}

export interface Begrip {
  id: string
  naam: string
  uitleg: string
}

export interface GebiedFeature {
  type: 'Feature'
  properties: { code: string; naam: string; soort: 'buurt' | 'wijk'; wijk?: string }
  geometry: { type: 'MultiPolygon'; coordinates: number[][][][] }
}

export interface Gebieden {
  type: 'FeatureCollection'
  bron: string
  features: GebiedFeature[]
}
