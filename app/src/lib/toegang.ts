// Wie heeft een campagnedeel, en wie mag het zien. Pure functies, zodat de
// regel te toetsen is zonder browser.
//
// De schil verbergt hiermee alleen (menu, kiezers, links). Of een bezoeker een
// afgeschermd bestand krijgt, beslist de server bij elke aanvraag; een fout
// hier kan dus hooguit een link tonen die op 'geen toegang' uitkomt.

import type { Manifest, Partij, Sessie } from './soorten.ts'

/** De laatste raadsverkiezing van de gemeente: daar hangt het campagnedeel aan. */
export function laatsteRaad(manifest: Manifest): string | null {
  const raad = manifest.verkiezingen.filter((v) => v.soort === 'GR')
  return raad[raad.length - 1]?.id ?? null
}

/**
 * Maakt de pijplijn voor deze partij een kansenkaart? Ja bij een eigen lijst bij
 * de laatste raadsverkiezing, en bij een aangekondigde samenvoeging (vooruitblik)
 * waarvan de onderdelen toen nog apart meededen. Wie alleen op een gezamenlijke
 * lijst stond hoort bij die lijst, en een optelsom zonder vooruitblik
 * (ChristenUnie-SGP) is geen partij die campagne voert.
 *
 * Dezelfde regel staat in heeft_campagnedeel (pijplijn/kansen.py) en in
 * partijenMetCampagnedeel (deploy/api/registerlib.mjs); de drie moeten gelijk
 * blijven, anders toont de schil een kaart die er niet is of verbergt ze er een.
 */
export function heeftCampagnedeel(partij: Partij, raad: string): boolean {
  const ingang = partij.lijsten[raad]
  if (!ingang) return false
  return !ingang.via || (partij.vooruitblik === true && ingang.via === 'onderdelen')
}

/** De partijen waarvoor de pijplijn een kansenkaart maakt, in de volgorde van het manifest. */
export function partijenMetDashboard(manifest: Manifest): Partij[] {
  const raad = laatsteRaad(manifest)
  return raad ? manifest.partijen.filter((p) => heeftCampagnedeel(p, raad)) : []
}

type Wijze = 'rechtstreeks' | 'onderdeel' | null

/**
 * Hoe komt deze bezoeker aan het campagnedeel van deze partij? 'rechtstreeks':
 * beheerder, of een koppeling aan de partij zelf of aan alle partijen van de
 * gemeente. 'onderdeel': een koppeling aan een partij die opgaat in deze
 * aangekondigde samenvoeging. Dat werkt maar één kant op: een koppeling aan de
 * samenvoeging opent de kaarten van haar onderdelen niet, en lid zijn van het
 * ene onderdeel opent de kaart van het andere niet.
 *
 * Dezelfde regel als komtMee in deploy/api/toegangslib.mjs; de twee moeten
 * gelijk blijven, anders toont het menu een kaart die de poort weigert.
 */
function wijze(sessie: Sessie, manifest: Manifest, partij: string): Wijze {
  if (!sessie.ingelogd) return null
  if (sessie.beheerder) return 'rechtstreeks'
  const hier = (sessie.toegang ?? []).filter((t) => t.gemeente === manifest.slug)
  // /api/ik noemt ook de samenvoegingen die uit de koppelingen volgen
  // (`viaOnderdelen`). Dat zijn geen koppelingen: er volgt zelf niets meer uit,
  // anders zou toegang van samenvoeging op samenvoeging doorschuiven.
  const koppelingen = hier.filter((t) => !t.viaOnderdelen)
  if (koppelingen.some((t) => !t.partij || t.partij === partij)) return 'rechtstreeks'
  if (hier.some((t) => t.viaOnderdelen && t.partij === partij)) return 'onderdeel'
  // Hetzelfde uit het manifest afgeleid, voor een api die de regel hierboven nog niet meestuurt.
  const raad = laatsteRaad(manifest)
  const doel = manifest.partijen.find((p) => p.id === partij)
  if (!raad || !doel || doel.vooruitblik !== true || !heeftCampagnedeel(doel, raad)) return null
  return koppelingen.some((t) => !!t.partij && gaatOpIn(manifest, raad, t.partij, doel)) ? 'onderdeel' : null
}

/**
 * Gaat deze partij op in de samenvoeging `doel`? Twee manieren, en geen derde:
 * ze staat zelf tussen de onderdelen, of ze is zelf een gezamenlijke lijst
 * waarvan alle onderdelen tussen die van de samenvoeging staan. Dat tweede is
 * nodig omdat de pijplijn een geneste samenvoeging uitvlakt: gaat Roos en Eik
 * samen met Lokaal Belang, dan noemt het manifest bij de samenvoeging Roos, Eik
 * en Lokaal Belang, en niet Roos en Eik. Alle onderdelen, niet één: een lijst
 * die maar half opgaat, hoort er niet bij.
 */
function gaatOpIn(manifest: Manifest, raad: string, eigen: string, doel: Partij): boolean {
  const onderdelen = doel.onderdelen ?? []
  if (onderdelen.includes(eigen)) return true
  if (eigen === doel.id) return false
  const lijst = manifest.partijen.find((p) => p.id === eigen)
  // De api kent de onderdelen alleen van partijen met een campagnedeel
  // (registerlib.mjs); hier dezelfde eis, zodat de schil niet ruimer oordeelt.
  if (!lijst || !heeftCampagnedeel(lijst, raad)) return false
  const eigenOnderdelen = lijst.onderdelen ?? []
  // Zonder onderdelen is `every` waar voor een lege lijst: dan zou elke losse partij bij elke samenvoeging horen.
  return eigenOnderdelen.length > 0 && eigenOnderdelen.every((o) => onderdelen.includes(o))
}

/** Mag deze bezoeker het campagnedeel van deze partij in de gemeente van dit manifest zien? */
export function magPartij(sessie: Sessie, manifest: Manifest, partij: string): boolean {
  return wijze(sessie, manifest, partij) !== null
}

/**
 * De partijen met een campagnedeel die deze bezoeker in deze gemeente mag zien.
 * Eerst waar de bezoeker rechtstreeks bij hoort, dan de samenvoegingen die via
 * een onderdeel meekomen: het menu opent de eerste, en een lid van een partij
 * verwacht daar de kaart van de eigen partij.
 */
export function partijenVoor(sessie: Sessie, manifest: Manifest): Partij[] {
  const metWijze = partijenMetDashboard(manifest).map((partij) => ({ partij, wijze: wijze(sessie, manifest, partij.id) }))
  return [
    ...metWijze.filter((r) => r.wijze === 'rechtstreeks'),
    ...metWijze.filter((r) => r.wijze === 'onderdeel'),
  ].map((r) => r.partij)
}

/** Is dit de kaart van een samenvoeging die er nog niet is: een vooruitblik, opgeteld uit lijsten die apart meededen? */
export function isVooruitblik(manifest: Manifest, partij: Partij): boolean {
  const raad = laatsteRaad(manifest)
  return !!raad && partij.vooruitblik === true && partij.lijsten[raad]?.via === 'onderdelen'
}
