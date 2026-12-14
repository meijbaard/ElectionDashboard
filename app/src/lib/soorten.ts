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
  /** Er is een bestand met stemmen per kandidaat (kandidaten/<id>.json); alleen bij raadsverkiezingen. */
  kandidaten?: boolean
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
  /** Een gezamenlijke partij: de partijen waaruit ze bestaat. */
  onderdelen?: string[]
  /**
   * De samenvoeging van de onderdelen is aangekondigd. Zo'n partij krijgt ook een
   * kansenkaart waar haar onderdelen nog apart meededen, en wie aan een onderdeel
   * gekoppeld is mag die zien. Het veld staat er alleen als het geldt (nooit false).
   */
  vooruitblik?: true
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

// --- Stemmen per kandidaat: openbaar, per raadsverkiezing (pijplijn/voorkeur.py) ---

export interface Kandidaat {
  nr: number
  naam: string
  woonplaats: string | null
  stemmen: number
  gekozen: boolean
  /** Gekozen met voorkeurstemmen (en niet op lijstvolgorde). */
  met_voorkeur: boolean
  drempel_gehaald: boolean
  /** Stemmen per stembureau, in de volgorde van de stembureaus van deze verkiezing in uitslagen.json. */
  per_bureau: number[]
}

export interface Kandidatenlijst {
  nr: number
  naam: string
  /** De partij uit het manifest waarvan dit de eigen lijst is; null als er geen is. */
  partij: string | null
  stemmen: number
  zetels?: number | null
  kandidaten: Kandidaat[]
}

/** data/gemeenten/<slug>/kandidaten/<verkiezing>.json: alle lijsten van één raadsverkiezing. */
export interface Kandidaten {
  gemeente: string
  verkiezing: string
  voorkeurdrempel: { procent: number | null; stemmen: number | null }
  heeft_namen: boolean
  heeft_gekozenen: boolean
  lijsten: Kandidatenlijst[]
}

// --- Landelijke optelsom: openbaar (pijplijn/landelijk.py) ---

export interface LandelijkePartij {
  stemmen: number
  /** Aantal gemeenten waar de partij op het stembiljet stond; alleen bij bron 'gemeenten'. */
  gemeenten?: number
  /** Geldige stemmen waar de partij op het stembiljet stond. */
  geldig_waar: number
  /** stemmen / geldig in heel Nederland. */
  aandeel: number
  /** stemmen / geldig_waar: bij een raadsverkiezing de zinvolle maat. */
  aandeel_waar: number
}

export interface LandelijkeVerkiezing {
  soort: Soort
  datum: string
  /** 'totaaltelling': de Kiesraad-telling (Kamer, Staten, Europa); 'gemeenten': de optelsom van alle gemeenten (raad). */
  bron: 'totaaltelling' | 'gemeenten'
  geldig: number
  gemeenten: number
  partijen: Record<string, LandelijkePartij>
}

/** data/landelijk.json. Alleen landelijke partijen; lokale partijen staan er niet in. */
export interface Landelijk {
  toelichting?: string
  verkiezingen: Record<string, LandelijkeVerkiezing>
}

// --- Afgeschermd: campagneplanning, alleen voor ingelogde partijen (pijplijn/kansen.py) ---

export type Typering = 'winnen' | 'mobiliseren' | 'vasthouden' | 'lage prioriteit'

export interface Mobilisatiescenario { id: 'gemiddelde' | 'helft'; stemmen: number }

/**
 * De beweging hier naast de landelijke tussen dezelfde twee raadsverkiezingen.
 * Alleen duiding: telt niet mee in winbaar, potentieel of typering.
 */
export interface Landelijkebeweging {
  /** Verschil in het aandeel hier, in procentpunt. */
  hier: number
  /** Verschil landelijk (aandeel waar de partij meedeed; bij een samengestelde partij heel Nederland), in procentpunt. */
  landelijk: number
  /** Aandeel toen hier × (landelijk nu / landelijk toen), als fractie. */
  verwacht: number
  /** Aandeel nu hier min verwacht, in procentpunt. */
  afwijking: number
}

export interface Kansonderdelen {
  /** Verschil met het eigen gemeentegemiddelde, in procentpunten en in stemmen die dat scheelt. */
  achterstand: { punten: number; stemmen: number }
  gat: { landelijk: number; verwacht: number; punten: number; stemmen: number; pool: number; verkiezingen: number } | null
  /**
   * `aanhang_geschat`: de laatste Kamerlijst was gezamenlijk; de aanhang is dan het
   * aandeel van die lijst in de buurt, verdeeld naar de raadsstemmen van de partijen daar.
   */
  mobilisatie: {
    uitval: number; thuisblijvers: number; aanhang: number; aanhang_geschat?: boolean; stemmen: number; pool: number
    /**
     * Twee aannames over hoeveel thuisblijvers terugkomen. 'gemiddelde': de buurt
     * komt op de uitval van de gemeente (= `stemmen`, waarmee het potentieel rekent).
     * 'helft': de helft van de thuisblijvers t.o.v. de Kamerverkiezing komt terug.
     * Beide maal de aanhang. Ontbreekt in kansen.json van vóór deze uitbreiding.
     */
    scenarios?: Mobilisatiescenario[]
  } | null
  /** Leeg als de partij bij de vorige raadsverkiezing op een gezamenlijke lijst stond; de reden staat bij de kanttekeningen. */
  trend: { punten: number; relatief: number | null } | null
  beweeglijkheid: number | null
  /** Ontbreekt in kansen.json van vóór stap 4; null als het niet te berekenen is (lokale partij, geen trend, geen landelijk.json, of de partij deed landelijk de ene keer in minder dan de helft zoveel gemeenten mee; dan staat er een aanname bij de buurt). */
  landelijke_beweging?: Landelijkebeweging | null
}

export interface Kansbuurt {
  code: string
  naam: string
  /** Buurten zonder stembureau die hier vermoedelijk stemmen. */
  bedient: string[]
  stembureaus: string[]
  geldig: number
  stemmen: number
  aandeel: number
  /** Alleen op de kaart van een samenvoeging: wat elk onderdeel hier aan de optelsom bijdraagt. */
  bijdragen?: { id: string; stemmen: number }[] | null
  onderdelen: Kansonderdelen
  winbaar: number
  mobiliseerbaar: number
  potentieel: number
  typering: Typering
  zekerheid: 'redelijk' | 'beperkt' | 'laag'
  kanttekeningen: string[]
}

/** Eén behoudscenario: de onderdelen als één lijst, met dit deel van hun opgetelde stemmen. */
export interface Behoudscenario {
  /** 1 = elke kiezer van de onderdelen stemt op de gezamenlijke lijst. */
  behoud: number
  stemmen: number
  zetels: number
  tot_volgende_zetel: number | null
  marge_laatste_zetel: number | null
}

/** Vooruitblik op een aangekondigde samenvoeging: de onderdelen deden bij de laatste raadsverkiezing nog apart mee. */
export interface Samenvoeging {
  onderdelen: { id: string; naam: string; stemmen: number; zetels: number | null }[]
  zetels_apart: number | null
  /** Leeg als de uitslag geen zetelverdeling heeft. */
  scenarios: Behoudscenario[]
  toelichting: string
  /**
   * Wat de samenvoeging landelijk deed: aandeel van de gezamenlijke lijst bij `naar`
   * gedeeld door de optelsom van de onderdelen bij `van` (beide Tweede Kamer), in de
   * gemeente (`hier`) en in heel Nederland (`landelijk`). Ontbreekt of null als er zo'n paar niet is.
   */
  landelijk_behoud?: { van: string; naar: string; hier: number; landelijk: number } | null
}

// De velden met een vraagteken schrijft de pijplijn sinds de vooruitblik altijd;
// een kaart van daarvoor heeft ze niet, en de pagina leest dat als 'leeg'.
export interface Kansen {
  gemeente: string
  partij: { id: string; naam: string; soort?: string }
  /** `landelijk`: alleen verkiezingen waar de stemmen zuiver van deze partij zijn (eigen lijst, of de optelsom van haar onderdelen). */
  verkiezingen: { nu: string; vorige: string | null; landelijk: string[]; kamer: string | null }
  /** De landelijke verkiezingen die voor deze partij zijn afgevallen omdat ze daar op een gezamenlijke lijst stond, en welke. */
  gezamenlijk_landelijk?: { partij: string; naam: string; verkiezingen: string[] } | null
  samenvoeging?: Samenvoeging | null
  gemeentecijfers: {
    stemmen: number
    aandeel: number | null
    maatstaf: number
    landelijk: number | null
    omzetting: number | null
    trend: number | null
    uitval: number | null
    beweeglijkheid: number | null
    /** Als bij de buurten, over dezelfde buurten in beide verkiezingen als de trend. */
    landelijke_beweging?: Landelijkebeweging | null
    /**
     * Op de kaart van een samenvoeging is `aantal` de som van de zetels van de
     * onderdelen, terwijl de marges uit het scenario met volledig behoud komen:
     * die horen bij de zetels als één lijst, niet bij `aantal`.
     */
    zetels: { aantal: number | null; raad: number; tot_volgende_zetel: number | null; marge_laatste_zetel: number | null } | null
  }
  regels: { sterk_vanaf: number; drempel_stemmen: number; weinig_stemmen: number; matig_stemmen: number }
  typeringen: Record<Typering, string>
  totaal: { winbaar: number; mobiliseerbaar: number; potentieel: number }
  buurten: Kansbuurt[]
}

/** Wat /api/ik over de bezoeker zegt. De schil verbergt hiermee; de server beslist. */
export interface Toegang {
  gemeente: string
  gemeenteNaam?: string
  /** Leeg = alle partijen in die gemeente. */
  partij: string | null
  partijNaam?: string | null
  rol: string
  /**
   * Geen eigen koppeling: de kaart van een aangekondigde samenvoeging die
   * meekomt met een koppeling aan deze onderdelen. Altijd alleen kijken.
   */
  viaOnderdelen?: string[]
}

/** Het antwoord van /api/ik (deploy/api/accountroutes.mjs). */
export interface Sessie {
  ingelogd: boolean
  naam?: string
  email?: string
  /** Platformbeheerder: mag alles zien en beheren. */
  beheerder?: boolean
  toegang?: Toegang[]
  /** Mag dit account mensen uitnodigen? */
  beheert?: boolean
  /** Is het wachtwoord in deze sessie kort geleden opnieuw bevestigd? */
  herbevestigd?: boolean
  factoren?: { totp: boolean; passkeys: number; backupCodes: number }
}
