// 'Samen op één lijst' in de zetelsimulator: de keuze in het adres en de
// knoppen voor aangekondigde samenvoegingen.
//
// In het adres staan partij-id's uit het manifest (?samen=groenlinks,pvda) en
// geen lijstnummers: een lijstnummer verschilt per verkiezing en per gemeente,
// een partij-id niet. Zo blijft een gedeelde link kloppen en overleeft de keuze
// een wissel van verkiezing.

import type { Partij } from './soorten.ts'

/**
 * De lijstnummers waarmee een partij bij deze verkiezing zelf op het stembiljet
 * stond. Leeg als ze niet meedeed, op een gezamenlijke lijst stond of een
 * optelsom is: dan is er geen eigen lijst om samen te voegen.
 */
export function eigenLijsten(partij: Partij | undefined, verkiezing: string): number[] {
  const ingang = partij?.lijsten[verkiezing]
  return ingang && !ingang.via ? ingang.nrs : []
}

/**
 * Vertaalt ?samen= naar de lijstnummers van deze verkiezing. Wat niet past valt
 * stil af (een onbekend id, een partij die hier niet apart meedeed): een link
 * van een andere verkiezing of gemeente mag de pagina niet breken.
 */
export function samenUitAdres(waarde: unknown, partijen: Partij[], verkiezing: string, lijstnrs: number[]): number[] {
  // Een veld dat twee keer in het adres staat komt als lijst binnen.
  const tekst = (Array.isArray(waarde) ? waarde : [waarde]).filter((deel): deel is string => typeof deel === 'string').join(',')
  const perId = new Map(partijen.map((p) => [p.id, p]))
  const bestaat = new Set(lijstnrs)
  const uit: number[] = []
  for (const id of tekst.split(',')) {
    for (const nr of eigenLijsten(perId.get(id.trim()), verkiezing)) {
      if (bestaat.has(nr) && !uit.includes(nr)) uit.push(nr)
    }
  }
  return uit
}

/**
 * De keuze als waarde voor ?samen=, of niets als er niets gekozen is. Op
 * lijstnummer gesorteerd, zodat dezelfde keuze altijd hetzelfde adres geeft.
 */
export function samenNaarAdres(nrs: number[], partijen: Partij[], verkiezing: string): string | undefined {
  const ids: string[] = []
  for (const nr of [...nrs].sort((a, b) => a - b)) {
    const partij = partijen.find((p) => eigenLijsten(p, verkiezing).includes(nr))
    if (partij && !ids.includes(partij.id)) ids.push(partij.id)
  }
  return ids.length ? ids.join(',') : undefined
}

/** Dezelfde lijsten, in welke volgorde ook. */
export function zelfdeLijsten(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((nr) => b.includes(nr))
}

export interface Aangekondigd {
  /** De gezamenlijke partij uit het manifest: haar naam en kleur staan op de knop en op de samengevoegde lijst. */
  partij: Partij
  onderdelen: Partij[]
  nrs: number[]
}

/**
 * De aangekondigde samenvoegingen (vooruitblik) die bij deze verkiezing door te
 * rekenen zijn: alle onderdelen deden apart mee. Stonden ze al op één lijst, of
 * ontbrak er een, dan valt er niets samen te voegen en is er geen knop.
 */
export function aangekondigd(partijen: Partij[], verkiezing: string, lijstnrs: number[]): Aangekondigd[] {
  const perId = new Map(partijen.map((p) => [p.id, p]))
  const bestaat = new Set(lijstnrs)
  const uit: Aangekondigd[] = []
  for (const partij of partijen) {
    if (partij.vooruitblik !== true || (partij.onderdelen?.length ?? 0) < 2) continue
    const onderdelen = partij.onderdelen!.map((id) => perId.get(id))
    const perOnderdeel = onderdelen.map((onderdeel) => eigenLijsten(onderdeel, verkiezing).filter((nr) => bestaat.has(nr)))
    if (perOnderdeel.some((nrs) => !nrs.length)) continue
    uit.push({ partij, onderdelen: onderdelen as Partij[], nrs: perOnderdeel.flat() })
  }
  return uit
}
