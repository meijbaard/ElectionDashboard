// Rekenen met uitslagen: opkomst, vergelijken door de jaren, cijfers per buurt.
// Alles hier is een pure functie van de data, zodat het te toetsen is.

import type { Landelijk, Landelijkebeweging, Manifest, Partij, Stembureau, Uitslag, VerkiezingRegel, VerwanteLijsten } from './soorten.ts'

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
  /** Onderdelen die die keer niet meededen: de optelsom is dan die van een kleinere partij. */
  ontbreekt?: string[]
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
    return { verkiezing, aandeel: stand.stemmen / geldig, stemmen: stand.stemmen, via: stand.via, ontbreekt: stand.ontbreekt }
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

// --- Uitgebrachte stemmen per buurt ---
// Echte opkomst bestaat alleen voor de hele gemeente: de kiesgerechtigden per
// stembureau zijn onbruikbaar, en je mag overal in de gemeente stemmen. Per
// buurt rekenen we daarom met de geldige stemmen in de gewone stembureaus die
// er staan, en vergelijken we verkiezingen alleen als die stembureaus dezelfde
// zijn gebleven, in aantal.

export interface Buurtstemmen {
  verkiezing: VerkiezingRegel
  /** Null als er die keer geen eigen gewoon stembureau in de buurt stond. */
  geldig: number | null
  stembureaus: number | null
}

/** De geldige stemmen in de gewone stembureaus van één buurt, per verkiezing. */
export function stemmenInBuurt(
  manifest: Manifest,
  uitslagen: Record<string, Uitslag>,
  verkiezingen: VerkiezingRegel[],
  buurt: string,
): Buurtstemmen[] {
  return verkiezingen.map((verkiezing) => {
    const cijfer = buurtcijfers(manifest, uitslagen[verkiezing.id]).get(buurt)
    // De cijfers van een buurt zonder stembureau zijn die van de buurman: dat zijn niet haar kiezers.
    if (!cijfer || cijfer.viaBuurt) return { verkiezing, geldig: null, stembureaus: null }
    return { verkiezing, geldig: cijfer.geldig, stembureaus: cijfer.stembureaus.length }
  })
}

/**
 * De laatste raadsverkiezing en de laatste Kamerverkiezing daarvóór. Juist
 * die volgorde: de Kamer laat zien hoeveel mensen in de buurt kunnen komen,
 * de raad daarna hoeveel er kwamen. Null als er zo'n paar niet is.
 */
export function raadEnKamer(verkiezingen: VerkiezingRegel[]): { raad: VerkiezingRegel; kamer: VerkiezingRegel } | null {
  const laatste = (lijst: VerkiezingRegel[]) => (lijst.length ? lijst.reduce((a, b) => (a.datum > b.datum ? a : b)) : null)
  const raad = laatste(verkiezingen.filter((v) => v.soort === 'GR'))
  if (!raad) return null
  const kamer = laatste(verkiezingen.filter((v) => v.soort === 'TK' && v.datum < raad.datum))
  return kamer ? { raad, kamer } : null
}

export interface Buurtopkomst {
  buurt: string
  /** Geldige stemmen in de gewone stembureaus bij de raadsverkiezing. */
  raad: number
  /** Idem bij de Kamerverkiezing; null als de buurt toen geen eigen stembureau had. */
  kamer: number | null
  /** raad / kamer; null zonder Kamercijfer. */
  verhouding: number | null
  /** Beide keren een eigen stembureau, en evenveel: alleen dan zegt de verhouding iets over dezelfde kiezers. */
  vergelijkbaar: boolean
  stembureaus: { raad: number; kamer: number | null }
}

export interface Opkomstvergelijking {
  buurten: Buurtopkomst[]
  /** Som raad / som Kamer over de vergelijkbare buurten; null als er geen zijn. */
  gemiddelde: number | null
}

/**
 * Per buurt met een eigen gewoon stembureau bij de raad: de geldige stemmen
 * bij de raad tegenover die bij de Kamer. Vergelijkbare buurten eerst, van
 * laagste naar hoogste verhouding: bovenaan staat waar het meest thuisbleef.
 * Het gemiddelde gaat alleen over vergelijkbare buurten, zodat een verhuisd
 * stembureau het niet scheeftrekt.
 */
export function opkomstPerBuurt(manifest: Manifest, raad: Uitslag, kamer: Uitslag): Opkomstvergelijking {
  const bijKamer = buurtcijfers(manifest, kamer)
  const buurten: Buurtopkomst[] = []
  let somRaad = 0
  let somKamer = 0
  for (const cijfer of buurtcijfers(manifest, raad).values()) {
    if (cijfer.viaBuurt) continue
    const k = bijKamer.get(cijfer.buurt)
    const eigen = k && !k.viaBuurt ? k : null
    const verhouding = eigen && eigen.geldig ? cijfer.geldig / eigen.geldig : null
    // Zoals vergelijkbaar() in kansen.py: beide keren geldige stemmen en evenveel stembureaus,
    // zodat deze tabel en de kansenkaart dezelfde buurten en hetzelfde gemiddelde gebruiken.
    const vergelijkbaar = verhouding !== null && cijfer.geldig > 0 && eigen!.stembureaus.length === cijfer.stembureaus.length
    if (vergelijkbaar) { somRaad += cijfer.geldig; somKamer += eigen!.geldig }
    buurten.push({
      buurt: cijfer.buurt, raad: cijfer.geldig, kamer: eigen ? eigen.geldig : null, verhouding, vergelijkbaar,
      stembureaus: { raad: cijfer.stembureaus.length, kamer: eigen ? eigen.stembureaus.length : null },
    })
  }
  const volgorde = (b: Buurtopkomst) => b.verhouding ?? Infinity
  buurten.sort((a, b) => Number(b.vergelijkbaar) - Number(a.vergelijkbaar) || volgorde(a) - volgorde(b) || a.buurt.localeCompare(b.buurt))
  return { buurten, gemiddelde: somKamer ? somRaad / somKamer : null }
}

// --- Lokaal naast landelijk ---
// De landelijke cijfers komen uit data/landelijk.json (pijplijn/landelijk.py).

/**
 * Rekent de landelijke lijn van deze partij over heel Nederland? Bij een partij
 * die uit andere is ontstaan wel: haar onderdelen deden lang niet overal samen
 * mee (bij de raad in 2022 in 49 gemeenten samen en elders apart). Het aandeel
 * waar 'de partij' meedeed is dan niet te bepalen zonder dezelfde gemeenten
 * twee keer te tellen; het aandeel in heel Nederland wel, door op te tellen.
 */
export const landelijkOverHeelNederland = (partij: Pick<Partij, 'onderdelen'>): boolean => Boolean(partij.onderdelen?.length)

/**
 * Het landelijke aandeel van een partij per verkiezing, als fractie, of null
 * als ze er landelijk niet in staat.
 *
 * - Gewone partij: het aandeel waar ze op het stembiljet stond (`aandeel_waar`).
 *   Bij de raad doet ze niet in elke gemeente mee, bij de Staten niet in elke
 *   provincie; bij Kamer en Europa is dat gelijk aan het aandeel in heel Nederland.
 *   Zo is het dezelfde maat als `landelijk_aandeel` in kansen.py.
 * - Partij met onderdelen: steeds de som van het aandeel in heel Nederland van
 *   de partij zelf en haar onderdelen. Waar ze via haar onderdelen meedeed is dat
 *   de optelsom van die onderdelen; waar ze een eigen lijst had telt een
 *   onderdeel dat elders nog apart meedeed gewoon mee. Zo blijft de lijn één maat.
 * - Lokale partijen staan nooit in landelijk.json: altijd null.
 */
export function landelijkeReeks(landelijk: Landelijk | null | undefined, partij: Partij, verkiezingen: Pick<VerkiezingRegel, 'id'>[]): (number | null)[] {
  return verkiezingen.map((v) => {
    const stand = landelijk?.verkiezingen[v.id]
    if (!stand || partij.soort === 'lokaal') return null
    if (landelijkOverHeelNederland(partij)) {
      const ids = [partij.id, ...(partij.onderdelen ?? [])]
      const delen = ids.map((id) => stand.partijen[id]).filter((p) => p !== undefined)
      return delen.length ? delen.reduce((som, p) => som + p.aandeel, 0) : null
    }
    return stand.partijen[partij.id]?.aandeel_waar ?? null
  })
}

/** Onder deze verhouding tussen het aantal gemeenten met een eigen lijst is `aandeel_waar` geen maat voor dezelfde partij meer. */
export const MIN_DEELNAME = 0.5

/**
 * In hoeveel gemeenten een partij bij twee raadsverkiezingen een eigen lijst
 * had, of null als dat niet van toepassing is: een andere bron dan de
 * optelsom van gemeenten (Kamer, Staten, Europa), of de partij ontbreekt.
 */
export function deelnameGemeenten(landelijk: Landelijk | null | undefined, partij: Pick<Partij, 'id'>, toen: string, nu: string): { toen: number; nu: number } | null {
  const [a, b] = [landelijk?.verkiezingen[toen], landelijk?.verkiezingen[nu]]
  if (a?.bron !== 'gemeenten' || b?.bron !== 'gemeenten') return null
  const [x, y] = [a.partijen[partij.id]?.gemeenten, b.partijen[partij.id]?.gemeenten]
  return x && y ? { toen: x, nu: y } : null
}

/**
 * Zegt de landelijke beweging van deze partij tussen twee verkiezingen iets?
 * Spiegel van vergelijkbaar_landelijk in kansen.py.
 *
 * Bij raadsverkiezingen is 'landelijk' het aandeel in de gemeenten waar de
 * partij een eigen lijst had. Deed ze de ene keer in veel minder gemeenten mee
 * dan de andere keer, dan meet het verschil vooral wélke gemeenten het waren:
 * GroenLinks stond bij de raad van 2022 in 175 gemeenten op het biljet en in
 * 2026 in 22, de rest ging op in GL-PvdA-lijsten. Onder de helft is er geen
 * zuivere vergelijking. Een partij met onderdelen valt hier niet onder: die
 * rekent over heel Nederland.
 */
export function vergelijkbaarLandelijk(landelijk: Landelijk | null | undefined, partij: Pick<Partij, 'id' | 'onderdelen'>, toen: string, nu: string): boolean {
  if (landelijkOverHeelNederland(partij)) return true
  const deelname = deelnameGemeenten(landelijk, partij, toen, nu)
  return !deelname || Math.min(deelname.toen, deelname.nu) >= MIN_DEELNAME * Math.max(deelname.toen, deelname.nu)
}

/**
 * De beweging hier naast de landelijke tussen twee verkiezingen. Alle
 * aandelen als fractie; `hier`, `landelijk` en `afwijking` komen terug in
 * procentpunt, `verwacht` als fractie (zoals in kansen.json).
 *
 * `verwacht` gaat uit van het vertrekpunt: groeit de partij landelijk met een
 * kwart, dan verwacht je hier ook een kwart meer, en niet evenveel punten. Een
 * partij die hier klein is kan landelijk 5 punt winnen zonder dat dat hier kan.
 * Null als een van de vier ontbreekt of de partij landelijk toen niets had.
 */
export function verschuiving(hierToen: number | null, hierNu: number | null, landToen: number | null, landNu: number | null): Landelijkebeweging | null {
  if (hierToen === null || hierNu === null || landToen === null || landNu === null || !(landToen > 0)) return null
  const verwacht = hierToen * (landNu / landToen)
  return { hier: (hierNu - hierToen) * 100, landelijk: (landNu - landToen) * 100, verwacht, afwijking: (hierNu - verwacht) * 100 }
}

export interface Verschuivingsregel {
  partij: Partij
  /** Aandeel hier, als fractie. */
  toen: number
  nu: number
  /** Verschil hier, in procentpunt. */
  hier: number
  /** Null als er geen zuivere landelijke vergelijking is; dan staat `deelname` erbij. */
  landelijk: Landelijkebeweging | null
  /** In hoeveel gemeenten de partij landelijk meedeed, als dat de vergelijking onmogelijk maakt. */
  deelname?: { toen: number; nu: number }
}

/**
 * Eén regel van de tabel 'verschuiving hier en landelijk', of null als de
 * partij er niet in hoort:
 * - ze stond hier toen of nu op een gezamenlijke lijst: die stemmen zijn niet
 *   van haar alleen, de landelijke wel;
 * - een onderdeel deed toen of nu niet mee: de optelsom is dan die van een
 *   kleinere partij (zoals is_zuiver in kansen.py);
 * - er is hier of landelijk geen aandeel.
 * Deed ze landelijk de ene keer in veel minder gemeenten mee dan de andere keer
 * (zie vergelijkbaarLandelijk), dan blijft de regel staan met het verschil hier,
 * maar zonder landelijke vergelijking.
 */
export function verschuivingsregel(
  landelijk: Landelijk | null | undefined,
  partij: Partij,
  toen: Reekspunt,
  nu: Reekspunt,
  landToen: number | null,
  landNu: number | null,
): Verschuivingsregel | null {
  const onzuiver = (p: Reekspunt) => p.via === 'gezamenlijk' || Boolean(p.ontbreekt?.length)
  if (onzuiver(toen) || onzuiver(nu) || toen.aandeel === null || nu.aandeel === null) return null
  const basis = { partij, toen: toen.aandeel, nu: nu.aandeel, hier: (nu.aandeel - toen.aandeel) * 100 }
  if (!vergelijkbaarLandelijk(landelijk, partij, toen.verkiezing.id, nu.verkiezing.id)) {
    return { ...basis, landelijk: null, deelname: deelnameGemeenten(landelijk, partij, toen.verkiezing.id, nu.verkiezing.id)! }
  }
  const v = verschuiving(toen.aandeel, nu.aandeel, landToen, landNu)
  return v ? { ...basis, landelijk: v } : null
}

// --- Schommelingen uitsplitsen ---
// Beschrijvend: wat er tussen twee verkiezingen veranderde, uitgesplitst. Niets
// hier zegt waarom kiezers iets deden; zie de uitleg bij elke functie.

export interface Ontleding {
  /** Stemmen nu min stemmen toen. */
  verschil: number
  /** Wat de partij had gewonnen of verloren als haar aandeel gelijk was gebleven en alleen het aantal stemmers veranderde. */
  opkomsteffect: number
  /** De rest: wat de verandering in aandeel opleverde, gerekend over de stemmers van nu. */
  aandeeleffect: number
}

/**
 * Splitst winst of verlies in stemmen in een opkomst- en een aandeeleffect:
 *   opkomsteffect = (geldig nu − geldig toen) × aandeel toen
 *   aandeeleffect = (aandeel nu − aandeel toen) × geldig nu
 * Samen is dat precies het verschil (de termen geldig nu × aandeel toen vallen
 * tegen elkaar weg). Niet afgerond: rond pas af bij het tonen, met afgerond(),
 * anders telt de tabel niet op.
 *
 * Zonder geldige stemmen is het aandeel 0 (er waren dan ook geen stemmen op de
 * partij). Zo blijft de som kloppen en komt er nooit NaN uit.
 */
export function ontleed(toen: { stemmen: number; geldig: number }, nu: { stemmen: number; geldig: number }): Ontleding {
  const aandeel = (t: { stemmen: number; geldig: number }) => (t.geldig > 0 ? t.stemmen / t.geldig : 0)
  const [a, b] = [aandeel(toen), aandeel(nu)]
  return { verschil: nu.stemmen - toen.stemmen, opkomsteffect: (nu.geldig - toen.geldig) * a, aandeeleffect: (b - a) * nu.geldig }
}

/**
 * Een ontleding in hele stemmen die optelt tot het verschil. Elk effect los
 * afronden kan er één naast zitten (0,5 + 0,5 wordt 1 + 1); daarom wordt het
 * opkomsteffect afgerond en is het aandeeleffect wat er van het verschil overblijft.
 */
export function afgerond(o: Ontleding): Ontleding {
  const verschil = Math.round(o.verschil)
  const opkomsteffect = Math.round(o.opkomsteffect)
  return { verschil, opkomsteffect, aandeeleffect: verschil - opkomsteffect }
}

/** Telt de partij hier mee bij het uitsplitsen? Niet bij een gezamenlijke lijst of een ontbrekend onderdeel: zie verschuivingsregel. */
export const zuiver = (stand: Pick<Partijstand, 'via' | 'ontbreekt'>): boolean => stand.via !== 'gezamenlijk' && !stand.ontbreekt?.length

export type Waaromniet = 'geen-stembureau-toen' | 'geen-stembureau-nu' | 'ander-aantal' | 'geen-stemmen'

/**
 * Of een buurt bij twee verkiezingen dezelfde kiezers telt: beide keren een eigen
 * gewoon stembureau, evenveel, en geldige stemmen. Dezelfde eis als bij
 * opkomstPerBuurt. Geeft null als de buurt vergelijkbaar is, anders de reden.
 */
export function waaromNietVergelijkbaar(toen: Buurtcijfer | undefined, nu: Buurtcijfer | undefined): Waaromniet | null {
  if (!toen || toen.viaBuurt) return 'geen-stembureau-toen'
  if (!nu || nu.viaBuurt) return 'geen-stembureau-nu'
  if (toen.stembureaus.length !== nu.stembureaus.length) return 'ander-aantal'
  if (!(toen.geldig > 0) || !(nu.geldig > 0)) return 'geen-stemmen'
  return null
}

export interface Buurtverandering {
  buurt: string
  /** Null als de buurt vergelijkbaar is; anders waarom niet. */
  waaromNiet: Waaromniet | null
  stembureaus: { toen: number | null; nu: number | null }
  /** Per partij-id de verandering in aandeel, in procentpunt. Leeg bij een niet-vergelijkbare buurt. */
  verandering: Record<string, number>
}

export interface Veranderingen {
  /** De partijen die meetellen: in beide verkiezingen met een eigen, volledige lijst. */
  partijen: Partij[]
  /** Per buurt met minstens één keer een eigen gewoon stembureau, in de volgorde van het manifest. */
  buurten: Buurtverandering[]
  /**
   * De verandering in de hele gemeente, in procentpunt, per partij-id. Telt alles:
   * ook stations, vervroegd stemmen en bijzondere stembureaus. Daarom niet de
   * maatstaf om een buurt tegen af te zetten; zie buurtenSamen.
   */
  gemeente: Record<string, number>
  /**
   * De verandering over de vergelijkbare buurten samen, in procentpunt, per
   * partij-id: de stemmen en geldige stemmen van die buurten opgeteld, toen en nu.
   * Dit telt dezelfde stemmen als de buurtcijfers (alleen gewone stembureaus, alleen
   * buurten die beide keren evenveel hadden), dus een buurt min dit cijfer vergelijkt
   * gelijk met gelijk. Zo rekent de kansenkaart ook de trend van de gemeente.
   * Null als geen enkele buurt vergelijkbaar is.
   */
  buurtenSamen: Record<string, number> | null
}

/**
 * Per buurt de verandering in aandeel van elke partij tussen twee verkiezingen.
 * Alleen buurten die beide keren dezelfde stembureaus hadden (in aantal) krijgen
 * cijfers: komt er een stembureau bij, dan stemt er een ander deel van de
 * omgeving en meet het verschil vooral dat. Partijen die toen of nu op een
 * gezamenlijke lijst stonden, of van wie een onderdeel ontbrak, vallen af: die
 * stemmen zijn niet van de partij alleen.
 */
export function veranderingPerBuurt(
  manifest: Manifest,
  partijen: Partij[],
  toen: { id: string; uitslag: Uitslag },
  nu: { id: string; uitslag: Uitslag },
): Veranderingen {
  const mee = partijen.filter((p) => {
    const [a, b] = [standVanPartij(p, toen.id, toen.uitslag), standVanPartij(p, nu.id, nu.uitslag)]
    return a && b && zuiver(a) && zuiver(b)
  })
  const aandeel = (p: Partij, v: { id: string; uitslag: Uitslag }, telling?: number[], geldig = v.uitslag.geldig) =>
    (geldig > 0 ? standVanPartij(p, v.id, v.uitslag, telling)!.stemmen / geldig : 0)
  const gemeente: Record<string, number> = {}
  for (const p of mee) gemeente[p.id] = (aandeel(p, nu) - aandeel(p, toen)) * 100

  const [bijToen, bijNu] = [buurtcijfers(manifest, toen.uitslag), buurtcijfers(manifest, nu.uitslag)]
  const eigen = (c: Buurtcijfer | undefined) => (c && !c.viaBuurt ? c : undefined)
  const buurten: Buurtverandering[] = []
  // De optelsom van de vergelijkbare buurten, per verkiezing op haar eigen lijstvolgorde.
  const samen = {
    toen: { stemmen: new Array<number>(toen.uitslag.lijsten.length).fill(0), geldig: 0 },
    nu: { stemmen: new Array<number>(nu.uitslag.lijsten.length).fill(0), geldig: 0 },
  }
  const telOp = (som: { stemmen: number[]; geldig: number }, c: Buurtcijfer) => {
    som.geldig += c.geldig
    c.stemmen.forEach((s, i) => { som.stemmen[i] += s })
  }
  for (const { code } of manifest.buurten) {
    const [a, b] = [eigen(bijToen.get(code)), eigen(bijNu.get(code))]
    if (!a && !b) continue
    const waaromNiet = waaromNietVergelijkbaar(a, b)
    const verandering: Record<string, number> = {}
    if (!waaromNiet) {
      for (const p of mee) verandering[p.id] = (aandeel(p, nu, b!.stemmen, b!.geldig) - aandeel(p, toen, a!.stemmen, a!.geldig)) * 100
      telOp(samen.toen, a!)
      telOp(samen.nu, b!)
    }
    buurten.push({ buurt: code, waaromNiet, stembureaus: { toen: a?.stembureaus.length ?? null, nu: b?.stembureaus.length ?? null }, verandering })
  }
  let buurtenSamen: Record<string, number> | null = null
  if (samen.toen.geldig > 0 && samen.nu.geldig > 0) {
    buurtenSamen = {}
    for (const p of mee) buurtenSamen[p.id] = (aandeel(p, nu, samen.nu.stemmen, samen.nu.geldig) - aandeel(p, toen, samen.toen.stemmen, samen.toen.geldig)) * 100
  }
  return { partijen: mee, buurten, gemeente, buurtenSamen }
}

/** Onder dit aantal vergelijkbare buurten tonen we geen samenhang: dan is bijna elk getal toeval. */
export const MIN_BUURTEN_SAMENHANG = 6

/**
 * De correlatie (Pearson r) tussen twee rijen getallen van gelijke lengte.
 * Let op wat r meet: of de twee rijen op dezelfde plekken boven of onder hun
 * eigen gemiddelde zitten, niet of ze boven of onder nul zitten. Twee partijen
 * die overal verloren, kunnen dus een negatieve r hebben.
 *
 * Null als het niet kan: minder dan twee paren, of een rij die nergens
 * verschilt (dan is er niets om samen mee te bewegen).
 */
export function samenhang(x: number[], y: number[]): number | null {
  const n = Math.min(x.length, y.length)
  if (n < 2) return null
  const gem = (r: number[]) => r.slice(0, n).reduce((s, w) => s + w, 0) / n
  const [mx, my] = [gem(x), gem(y)]
  let sxy = 0, sxx = 0, syy = 0
  for (let i = 0; i < n; i++) {
    const [dx, dy] = [x[i] - mx, y[i] - my]
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy
  }
  // Een rij die op afrondingsruis na gelijk is, heeft geen richting.
  if (sxx < 1e-12 || syy < 1e-12) return null
  return Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)))
}

export interface Paarsamenhang {
  a: Partij
  b: Partij
  r: number | null
}

/** Per paar partijen de samenhang van hun verandering over de vergelijkbare buurten, sterkste eerst. */
export function samenhangPerPaar(veranderingen: Veranderingen): Paarsamenhang[] {
  const vergelijkbaar = veranderingen.buurten.filter((b) => !b.waaromNiet)
  const { partijen } = veranderingen
  const uit: Paarsamenhang[] = []
  for (let i = 0; i < partijen.length; i++) {
    for (let j = i + 1; j < partijen.length; j++) {
      const [a, b] = [partijen[i], partijen[j]]
      uit.push({ a, b, r: samenhang(vergelijkbaar.map((v) => v.verandering[a.id]), vergelijkbaar.map((v) => v.verandering[b.id])) })
    }
  }
  return uit.sort((p, q) => Math.abs(q.r ?? 0) - Math.abs(p.r ?? 0))
}
