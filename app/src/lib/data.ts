// Haalt de data van de pijplijn op. Elk bestand één keer per bezoek.

import type { Begrip, Bron, Gebieden, GemeenteIngang, Manifest, Uitslagen, Wijkprofiel } from './soorten.ts'

const BASIS = '/data'
const geheugen = new Map<string, Promise<unknown>>()

export class DataFout extends Error {
  constructor(public pad: string, public status: number) {
    super(status === 404 ? `Niet gevonden: ${pad}` : `Kon ${pad} niet laden (${status})`)
  }
}

function haal<T>(pad: string): Promise<T> {
  let belofte = geheugen.get(pad) as Promise<T> | undefined
  if (!belofte) {
    belofte = fetch(`${BASIS}/${pad}`, { headers: { Accept: 'application/json' } }).then((antwoord) => {
      // Een enkele-pagina-app antwoordt op een onbekend pad met index.html;
      // dat is geen data, ook al is de status 200.
      const soort = antwoord.headers.get('content-type') ?? ''
      if (!antwoord.ok || soort.includes('text/html')) throw new DataFout(pad, antwoord.ok ? 404 : antwoord.status)
      return antwoord.json() as Promise<T>
    })
    // Een mislukte aanvraag niet onthouden: de volgende poging mag opnieuw.
    belofte.catch(() => geheugen.delete(pad))
    geheugen.set(pad, belofte)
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
