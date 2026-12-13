// Zetelverdeling volgens de Kieswet (hoofdstuk P), voor de simulator.
//
// Dezelfde regels als pijplijn/zetels.py, en getoetst met dezelfde gevallen
// (pijplijn/toetsgevallen/zetels.json): wat de pijplijn als officiële uitslag
// narekent en wat de simulator toont mogen nooit uit elkaar lopen.
//
//   - 19 zetels of meer: restzetels naar de grootste gemiddelden (D'Hondt).
//   - minder dan 19: restzetels naar de grootste overschotten, voor lijsten die
//     minstens 75% van de kiesdeler haalden; daarna grootste gemiddelden met
//     hoogstens één zetel per lijst.
//
// Stemmen zijn gehele getallen; we vergelijken breuken door kruislings te
// vermenigvuldigen in plaats van te delen, zodat er geen afronding in sluipt.
// De getallen blijven ver onder 2^53 (stemmen x zetels).

import type { Stelsel } from './soorten.ts'

export const GRENS_KLEINE_RAAD = 19

export interface Stap {
  soort: 'vol' | 'overschot' | 'gemiddelde' | 'meerderheid'
  lijst: number
  aantal?: number
  waarde?: number
  loting?: boolean
  van?: number
}

export interface Verdeling {
  zetels: number[]
  kiesdeler: number | null
  stelsel: Stelsel
  stappen: Stap[]
  loting: boolean
  uitgeput: number[]
}

export function stelselVoor(zetels: number): Stelsel {
  return zetels >= GRENS_KLEINE_RAAD ? 'gemiddelden' : 'overschotten'
}

/** Een breuk als teller en noemer; noemers zijn altijd positief. */
type Breuk = [number, number]
const groter = (a: Breuk, b: Breuk) => a[0] * b[1] > b[0] * a[1]
const gelijk = (a: Breuk, b: Breuk) => a[0] * b[1] === b[0] * a[1]

function beste(kandidaten: number[], waarde: (i: number) => Breuk, stemmen: number[]): [number, boolean] {
  let hoogste = waarde(kandidaten[0])
  for (const k of kandidaten) if (groter(waarde(k), hoogste)) hoogste = waarde(k)
  const top = kandidaten.filter((k) => gelijk(waarde(k), hoogste))
  // Bij een gelijke stand beslist in het echt het lot; hier de meeste stemmen,
  // dan het laagste lijstnummer, en de uitkomst meldt dat er geloot zou zijn.
  top.sort((a, b) => stemmen[b] - stemmen[a] || a - b)
  return [top[0], top.length > 1]
}

/**
 * Verdeelt `zetels` over lijsten.
 * @param kandidaten aantal kandidaten per lijst; een lijst krijgt er niet meer zetels dan dat.
 */
export function verdeel(stemmen: number[], zetels: number, stelsel?: Stelsel, kandidaten?: number[]): Verdeling {
  const gekozen = stelsel ?? stelselVoor(zetels)
  const aantal = stemmen.length
  const totaal = stemmen.reduce((a, b) => a + b, 0)
  const uitkomst: Verdeling = { zetels: new Array(aantal).fill(0), kiesdeler: null, stelsel: gekozen, stappen: [], loting: false, uitgeput: [] }
  if (totaal <= 0 || zetels <= 0) return uitkomst

  const plafond = kandidaten ?? new Array(aantal).fill(zetels)
  // kiesdeler = totaal / zetels; volle zetels = floor(stemmen * zetels / totaal)
  const vol = stemmen.map((s) => Math.floor((s * zetels) / totaal))
  const toegekend = vol.map((v, i) => Math.min(v, plafond[i]))
  const stappen: Stap[] = []
  toegekend.forEach((z, i) => { if (z) stappen.push({ soort: 'vol', lijst: i, aantal: z }) })
  let rest = zetels - toegekend.reduce((a, b) => a + b, 0)
  const alle = stemmen.map((_, i) => i)
  const uitgeput = new Set(alle.filter((i) => vol[i] > plafond[i]))

  const kanNog = (i: number) => {
    if (toegekend[i] < plafond[i]) return true
    uitgeput.add(i)
    return false
  }
  const gemiddelde = (i: number): Breuk => [stemmen[i], toegekend[i] + 1]
  const kenToe = (lijst: number, soort: Stap['soort'], waarde: Breuk, geloot: boolean) => {
    toegekend[lijst] += 1
    rest -= 1
    stappen.push({ soort, lijst, waarde: Math.round((waarde[0] / waarde[1]) * 1000) / 1000, loting: geloot })
    if (geloot) uitkomst.loting = true
  }

  if (gekozen === 'gemiddelden') {
    while (rest > 0) {
      const wie = alle.filter((i) => stemmen[i] > 0 && kanNog(i))
      if (!wie.length) break
      const [lijst, geloot] = beste(wie, gemiddelde, stemmen)
      kenToe(lijst, 'gemiddelde', gemiddelde(lijst), geloot)
    }
  } else {
    // overschot = stemmen - vol * totaal/zetels, als breuk met noemer `zetels`
    const overschot = (i: number): Breuk => [stemmen[i] * zetels - vol[i] * totaal, zetels]
    // drempel: stemmen >= 3/4 * totaal/zetels  <=>  4 * stemmen * zetels >= 3 * totaal
    const inAanmerking = alle.filter((i) => stemmen[i] > 0 && 4 * stemmen[i] * zetels >= 3 * totaal)
    while (rest > 0) {
      const wie = inAanmerking.filter((i) => kanNog(i))
      if (!wie.length) break
      const [lijst, geloot] = beste(wie, overschot, stemmen)
      kenToe(lijst, 'overschot', overschot(lijst), geloot)
      inAanmerking.splice(inAanmerking.indexOf(lijst), 1)
    }
    // Zetels over nadat elke lijst boven de drempel er één kreeg: grootste
    // gemiddelden, hoogstens één per lijst per ronde.
    while (rest > 0) {
      const nogNiet = alle.filter((i) => stemmen[i] > 0 && kanNog(i))
      if (!nogNiet.length) break
      while (rest > 0 && nogNiet.length) {
        const [lijst, geloot] = beste(nogNiet, gemiddelde, stemmen)
        kenToe(lijst, 'gemiddelde', gemiddelde(lijst), geloot)
        nogNiet.splice(nogNiet.indexOf(lijst), 1)
      }
    }
  }

  // Artikel P 9: een lijst met de volstrekte meerderheid van de stemmen maar
  // niet van de zetels krijgt er één bij, ten koste van de laatste restzetel.
  for (const i of alle) {
    if (2 * stemmen[i] > totaal && 2 * toegekend[i] <= zetels && toegekend[i] < plafond[i]) {
      const laatste = [...stappen].reverse().find((s) => s.soort !== 'vol' && s.lijst !== i)
      if (laatste) {
        toegekend[laatste.lijst] -= 1
        toegekend[i] += 1
        stappen.push({ soort: 'meerderheid', lijst: i, van: laatste.lijst })
      }
    }
  }

  uitkomst.zetels = toegekend
  uitkomst.kiesdeler = totaal / zetels
  uitkomst.stappen = stappen
  uitkomst.uitgeput = [...uitgeput].sort((a, b) => a - b)
  return uitkomst
}

export interface Marge {
  /** Zoveel extra stemmen (bij gelijkblijvende andere lijsten) geven een zetel erbij. */
  totVolgendeZetel: number | null
  /** Zoveel stemmen minder kosten de laatste zetel. */
  margeLaatsteZetel: number | null
}

/**
 * Hoeveel stemmen elke lijst van een zetel erbij of eraf zit.
 * Uitgerekend door te proberen (tweedeling), zodat het voor beide stelsels
 * klopt zonder de regels een tweede keer uit te schrijven.
 */
export function marges(stemmen: number[], zetels: number, stelsel?: Stelsel, kandidaten?: number[]): Marge[] {
  const basis = verdeel(stemmen, zetels, stelsel, kandidaten).zetels
  const totaal = Math.max(1, stemmen.reduce((a, b) => a + b, 0))
  return stemmen.map((_, i) => {
    const zetelsBij = (extra: number) => {
      const proef = [...stemmen]
      proef[i] = Math.max(0, proef[i] + extra)
      return verdeel(proef, zetels, stelsel, kandidaten).zetels[i]
    }
    let winst: number | null = null
    if (basis[i] < zetels && (!kandidaten || basis[i] < kandidaten[i])) {
      let laag = 0
      let hoog = totaal
      while (zetelsBij(hoog) <= basis[i] && hoog < 64 * totaal) hoog *= 2
      if (zetelsBij(hoog) > basis[i]) {
        while (hoog - laag > 1) {
          const midden = Math.floor((laag + hoog) / 2)
          if (zetelsBij(midden) > basis[i]) hoog = midden
          else laag = midden
        }
        winst = hoog
      }
    }
    let verlies: number | null = null
    if (basis[i] > 0) {
      let laag = 0
      let hoog = stemmen[i]
      while (hoog - laag > 1) {
        const midden = Math.floor((laag + hoog) / 2)
        if (zetelsBij(-midden) < basis[i]) hoog = midden
        else laag = midden
      }
      verlies = hoog
    }
    return { totVolgendeZetel: winst, margeLaatsteZetel: verlies }
  })
}
