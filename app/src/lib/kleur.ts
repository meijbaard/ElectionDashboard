// Kleurschalen voor de kaart.
//
// Drie soorten betekenis, drie soorten schaal:
//   - wie is de grootste     → de kleur van de partij (identiteit)
//   - hoe groot is het aandeel → één tint, licht naar donker (grootte)
//   - meer of minder dan gemiddeld → twee tinten met grijs in het midden (richting)
// Nooit een regenboog, en het midden van een verschilschaal is altijd grijs:
// 'gelijk aan het gemiddelde' moet eruitzien als niets.

export type Rgb = [number, number, number]

export function hexNaarRgb(hex: string): Rgb {
  const schoon = hex.replace('#', '')
  const vol = schoon.length === 3 ? schoon.split('').map((c) => c + c).join('') : schoon
  const getal = parseInt(vol, 16)
  return [(getal >> 16) & 255, (getal >> 8) & 255, getal & 255]
}

export function rgbNaarHex([r, g, b]: Rgb): string {
  return '#' + [r, g, b].map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')).join('')
}

export function meng(van: string, naar: string, deel: number): string {
  const a = hexNaarRgb(van)
  const b = hexNaarRgb(naar)
  const t = Math.max(0, Math.min(1, deel))
  return rgbNaarHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t])
}

/** Relatieve luminantie (WCAG), om te kiezen tussen lichte en donkere tekst. */
export function luminantie(hex: string): number {
  const [r, g, b] = hexNaarRgb(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Contrastverhouding volgens WCAG, van 1 (gelijk) tot 21 (zwart op wit). */
export function contrast(a: string, b: string): number {
  const [licht, donker] = [luminantie(a), luminantie(b)].sort((x, y) => y - x)
  return (licht + 0.05) / (donker + 0.05)
}

/**
 * Een partijkleur die tegen de achtergrond te weinig afsteekt (donkerblauw op
 * donker, geel op wit) schuift net genoeg op naar wit of zwart om een dunne
 * lijn leesbaar te houden. De tint blijft, dus de partij blijft herkenbaar.
 */
export function leesbaarOp(kleur: string, achtergrond: string, minimaal = 3): string {
  if (contrast(kleur, achtergrond) >= minimaal) return kleur
  const doel = luminantie(achtergrond) < 0.5 ? '#ffffff' : '#000000'
  for (let deel = 0.1; deel < 1; deel += 0.1) {
    const kandidaat = meng(kleur, doel, deel)
    if (contrast(kandidaat, achtergrond) >= minimaal) return kandidaat
  }
  return doel
}

export function tekstOp(achtergrond: string): string {
  return luminantie(achtergrond) > 0.4 ? '#15171c' : '#ffffff'
}

export interface Schaal {
  kleur: (waarde: number) => string
  /** Grenzen van de klassen, voor de legenda. */
  klassen: { van: number; tot: number; kleur: string }[]
}

/** Ronde stapgrootte zodat de legenda leesbare grenzen krijgt (5%, 10%, ...). */
function mooieStap(bereik: number, klassen: number): number {
  const ruw = bereik / klassen
  const macht = 10 ** Math.floor(Math.log10(ruw || 1))
  const keuze = [1, 2, 2.5, 5, 10].find((k) => k * macht >= ruw) ?? 10
  return keuze * macht
}

/**
 * Eén tint in vijf stappen, van bijna de ondergrond naar de volle kleur.
 * In klassen in plaats van een vloeiend verloop: vijf vlakken zijn op een
 * kaart uit elkaar te houden, honderd tinten niet.
 */
export function grootteschaal(waarden: number[], licht: string, vol: string, aantal = 5): Schaal {
  const max = Math.max(...waarden, 0.0001)
  const stap = mooieStap(max, aantal)
  const klassen = Array.from({ length: aantal }, (_, i) => ({
    van: i * stap,
    tot: (i + 1) * stap,
    kleur: meng(licht, vol, (i + 1) / aantal),
  }))
  return {
    klassen,
    kleur: (waarde) => klassen[Math.min(aantal - 1, Math.max(0, Math.floor(waarde / stap)))].kleur,
  }
}

/** Twee tinten rond nul, met een grijze middenklasse. Symmetrisch, zodat +5 en -5 even sterk ogen. */
export function verschilschaal(waarden: number[], laag: string, midden: string, hoog: string): Schaal {
  const uiterste = Math.max(...waarden.map(Math.abs), 0.0001)
  const stap = mooieStap(uiterste, 2.5)
  const grenzen = [-Infinity, -1.5 * stap, -0.5 * stap, 0.5 * stap, 1.5 * stap, Infinity]
  const kleuren = [laag, meng(midden, laag, 0.5), midden, meng(midden, hoog, 0.5), hoog]
  const klassen = kleuren.map((kleur, i) => ({ van: grenzen[i], tot: grenzen[i + 1], kleur }))
  return {
    klassen,
    kleur: (waarde) => (klassen.find((k) => waarde >= k.van && waarde < k.tot) ?? klassen[4]).kleur,
  }
}

/**
 * Tot waar de grijze middenklasse van een verschilschaal loopt: grijs is alles
 * met minder dan deze afstand tot nul. Die grens hangt af van de grootste waarde
 * (een halve stap) en kan dus ruim zijn; noem haar in de uitleg in plaats van
 * 'ongeveer gelijk'. Uit de schaal zelf gelezen, zodat tekst en kleur niet uiteenlopen.
 */
export const middengrens = (schaal: Schaal): number => schaal.klassen[2].tot
