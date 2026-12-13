import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Manifest, Partij, Sessie } from '../lib/soorten.ts'
import { magPartij as magPartijVolgens, partijenVoor } from '../lib/toegang.ts'

// Wie er is ingelogd en wat die mag zien. Inloggen is alleen nodig voor het
// campagnedeel (kansenkaart, wijkduiding); uitslagen zijn openbaar. Dit stuurt
// alleen wat de schil toont (menu, kiezers): of je de afgeschermde bestanden
// krijgt, beslissen nginx en de api bij elke aanvraag opnieuw.
export const useSessie = defineStore('sessie', () => {
  const sessie = ref<Sessie>({ ingelogd: false })
  /** De api heeft geantwoord; zonder api (alleen het openbare deel) tonen we ook geen inlogknop. */
  const bereikbaar = ref(false)
  let bezig: Promise<void> | null = null

  function laad(): Promise<void> {
    bezig ??= fetch('/api/ik', { headers: { Accept: 'application/json' } })
      .then(async (antwoord) => {
        const soort = antwoord.headers.get('content-type') ?? ''
        if (!soort.includes('application/json')) return
        bereikbaar.value = true
        sessie.value = antwoord.ok ? (await antwoord.json()) as Sessie : { ingelogd: false }
      })
      .catch(() => { /* geen api: het openbare deel werkt gewoon */ })
    return bezig
  }

  const ingelogd = computed(() => sessie.value.ingelogd)

  // De regels zelf staan in lib/toegang.ts, waar ze getoetst worden. Ze vragen
  // het manifest van de gemeente: daarin staat welke partijen een campagnedeel
  // hebben en welke aangekondigde samenvoeging bij welk onderdeel hoort.

  /** Mag deze bezoeker het campagnedeel van deze partij in deze gemeente zien? */
  function magPartij(manifest: Manifest, partij: string): boolean {
    return magPartijVolgens(sessie.value, manifest, partij)
  }

  /** De partijen met een campagnedeel die deze bezoeker in deze gemeente mag zien. */
  function partijenIn(manifest: Manifest): Partij[] {
    return partijenVoor(sessie.value, manifest)
  }

  return { sessie, bereikbaar, ingelogd, laad, magPartij, partijenIn }
})

// Welke partijen een kansenkaart hebben: een eigen lijst bij de laatste
// raadsverkiezing, of een aangekondigde samenvoeging waarvan de onderdelen toen
// apart meededen. De pijplijn en de api verwijzen naar deze naam; de regel staat
// in lib/toegang.ts.
export { partijenMetDashboard } from '../lib/toegang.ts'
