// Haalt de data van de pijplijn op. Elk bestand één keer per bezoek.

import type { Begrip, Bron, Gebieden, GemeenteIngang, Kandidaten, Kansen, Landelijk, Manifest, Uitslagen, Wijkprofiel } from './soorten.ts'

const BASIS = '/data'
// Afgeschermde bestanden (campagneplanning): nginx vraagt de api per aanvraag of deze bezoeker ze mag zien.
const AFGESCHERMD = '/partij-data'
const geheugen = new Map<string, Promise<unknown>>()

export class DataFout extends Error {
  constructor(public pad: string, public status: number) {
    super(status === 404 ? `Niet gevonden: ${pad}` : status === 401 ? 'Niet ingelogd' : status === 403 ? 'Geen toegang' : `Kon ${pad} niet laden (${status})`)
  }
}

function haal<T>(pad: string, basis = BASIS): Promise<T> {
  const sleutel = `${basis}/${pad}`
  let belofte = geheugen.get(sleutel) as Promise<T> | undefined
  if (!belofte) {
    belofte = fetch(sleutel, { headers: { Accept: 'application/json' } }).then((antwoord) => {
      // Een enkele-pagina-app antwoordt op een onbekend pad met index.html;
      // dat is geen data, ook al is de status 200.
      const soort = antwoord.headers.get('content-type') ?? ''
      if (!antwoord.ok || soort.includes('text/html')) throw new DataFout(pad, antwoord.ok ? 404 : antwoord.status)
      return antwoord.json() as Promise<T>
    })
    // Een mislukte aanvraag niet onthouden: de volgende poging mag opnieuw.
    belofte.catch(() => geheugen.delete(sleutel))
    geheugen.set(sleutel, belofte)
  }
  return belofte
}

export const laadIndex = () => haal<{ gemeenten: GemeenteIngang[] }>('index.json')
export const laadBronnen = () => haal<{ bronnen: Bron[] }>('bronnen.json')
export const laadBegrippen = () => haal<{ begrippen: Begrip[] }>('begrippen.json')
export const laadManifest = (slug: string) => haal<Manifest>(`gemeenten/${slug}/manifest.json`)
export const laadUitslagen = (slug: string) => haal<Uitslagen>(`gemeenten/${slug}/uitslagen.json`)
export const laadGebieden = (slug: string) => haal<Gebieden>(`gemeenten/${slug}/gebieden.geojson`)
export const laadWijkprofiel = (slug: string) => haal<Wijkprofiel>(`gemeenten/${slug}/wijkprofiel.json`)
/** Stemmen per kandidaat van één raadsverkiezing; bestaat alleen als het manifest bij die verkiezing `kandidaten` meldt. */
export const laadKandidaten = (slug: string, verkiezing: string) => haal<Kandidaten>(`gemeenten/${slug}/kandidaten/${verkiezing}.json`)

/** De landelijke optelsom per verkiezing. Openbaar; alleen de Jaren-pagina laadt het, en die kan zonder. */
export const laadLandelijk = () => haal<Landelijk>('landelijk.json')

export const laadKansen = (slug: string, partij: string) => haal<Kansen>(`${slug}/${partij}/kansen.json`, AFGESCHERMD)
