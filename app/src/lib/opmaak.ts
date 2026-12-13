// Getallen en data in Nederlandse notatie.

const geheel = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 0 })
const eenDecimaal = new Intl.NumberFormat('nl-NL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const datumLang = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export function getal(waarde: number | null | undefined): string {
  return waarde === null || waarde === undefined || Number.isNaN(waarde) ? '–' : geheel.format(waarde)
}

export function decimaal(waarde: number | null | undefined): string {
  return waarde === null || waarde === undefined || Number.isNaN(waarde) ? '–' : eenDecimaal.format(waarde)
}

/** Een fractie (0,123) als percentage ('12,3%'). */
export function procent(fractie: number | null | undefined): string {
  return fractie === null || fractie === undefined || Number.isNaN(fractie) ? '–' : eenDecimaal.format(fractie * 100) + '%'
}

/** Een verschil in procentpunten, altijd met teken: '+2,1' of '−0,4'. */
export function verschil(punten: number | null | undefined): string {
  if (punten === null || punten === undefined || Number.isNaN(punten)) return '–'
  const afgerond = Math.round(punten * 10) / 10
  if (afgerond === 0) return '0,0'
  return (afgerond > 0 ? '+' : '−') + eenDecimaal.format(Math.abs(afgerond))
}

export function datum(iso: string): string {
  return datumLang.format(new Date(iso + 'T00:00:00Z'))
}

/** Een waarde uit het wijkprofiel, met de eenheid erachter waar dat helpt. */
export function metEenheid(waarde: number | null | undefined, eenheid: string): string {
  if (waarde === null || waarde === undefined) return '–'
  const tekst = Number.isInteger(waarde) ? geheel.format(waarde) : eenDecimaal.format(waarde)
  if (eenheid === '%') return tekst + '%'
  if (eenheid === '× € 1.000') return '€ ' + geheel.format(waarde * 1000)
  if (eenheid === 'km') return tekst + ' km'
  return tekst
}
