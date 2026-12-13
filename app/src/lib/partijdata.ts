// Afgeschermde bestanden (campagneplanning: de kansenkaart) laden voor de
// gekozen gemeente en partij.
// De server beslist of de bezoeker ze krijgt; hier vertalen we zijn antwoord
// naar wat de pagina moet zeggen.

import { ref, shallowRef, watch, type Ref, type ShallowRef } from 'vue'
import { useGemeente } from '../stores/gemeente.ts'
import { DataFout } from './data.ts'

export type Partijfout = 'login' | 'toegang' | 'ontbreekt' | 'storing'

export function usePartijdata<T>(partij: () => string, laad: (slug: string, partij: string) => Promise<T>): {
  gegevens: ShallowRef<T | null>; fout: Ref<Partijfout | null>; bezig: Ref<boolean>
} {
  const winkel = useGemeente()
  const gegevens = shallowRef<T | null>(null)
  const fout = ref<Partijfout | null>(null)
  const bezig = ref(false)
  watch([() => winkel.slug, partij], async ([slug, id]) => {
    gegevens.value = null
    fout.value = null
    if (!slug || !id) return
    bezig.value = true
    try {
      const uitkomst = await laad(slug, id)
      // Intussen kan er al een andere partij of gemeente gekozen zijn.
      if (winkel.slug === slug && partij() === id) gegevens.value = uitkomst
    } catch (e) {
      if (winkel.slug !== slug || partij() !== id) return
      const status = e instanceof DataFout ? e.status : 0
      fout.value = status === 401 ? 'login' : status === 403 ? 'toegang' : status === 404 ? 'ontbreekt' : 'storing'
    } finally {
      if (winkel.slug === slug && partij() === id) bezig.value = false
    }
  }, { immediate: true })
  return { gegevens, fout, bezig }
}
