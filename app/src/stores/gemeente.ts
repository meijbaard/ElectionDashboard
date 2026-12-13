import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { laadManifest, laadUitslagen } from '../lib/data.ts'
import type { Manifest, Partij, Uitslag, VerkiezingRegel } from '../lib/soorten.ts'
import { vorigeVanSoort } from '../lib/uitslag.ts'

// De gekozen gemeente en verkiezing. De verkiezing staat ook in het adres
// (?v=GR2026), zodat een link naar precies deze weergave te delen is; de
// GemeenteSchil houdt adres en winkel gelijk.
export const useGemeente = defineStore('gemeente', () => {
  const slug = ref<string | null>(null)
  const manifest = shallowRef<Manifest | null>(null)
  const uitslagen = shallowRef<Record<string, Uitslag>>({})
  const bezig = ref(false)
  const fout = ref<string | null>(null)
  const verkiezingId = ref<string | null>(null)

  /**
   * Laadt een gemeente. `gewenst` is de verkiezing uit het adres: die wordt in
   * dezelfde stap gezet als de gegevens, zodat er geen moment is waarop de
   * nieuwste verkiezing gekozen lijkt en het adres daarmee overschreven wordt.
   */
  async function kies(nieuweSlug: string, gewenst?: string | null) {
    if (slug.value === nieuweSlug && manifest.value) return kiesVerkiezing(gewenst)
    slug.value = nieuweSlug
    bezig.value = true
    fout.value = null
    try {
      const [m, u] = await Promise.all([laadManifest(nieuweSlug), laadUitslagen(nieuweSlug)])
      // Intussen kan er al een andere gemeente gekozen zijn.
      if (slug.value !== nieuweSlug) return
      manifest.value = m
      uitslagen.value = u.verkiezingen
      if (gewenst && u.verkiezingen[gewenst]) verkiezingId.value = gewenst
      else if (!verkiezingId.value || !u.verkiezingen[verkiezingId.value]) verkiezingId.value = m.verkiezingen.at(-1)?.id ?? null
    } catch (e) {
      if (slug.value !== nieuweSlug) return
      manifest.value = null
      uitslagen.value = {}
      fout.value = e instanceof Error ? e.message : String(e)
    } finally {
      if (slug.value === nieuweSlug) bezig.value = false
    }
  }

  function kiesVerkiezing(id: string | null | undefined) {
    if (id && uitslagen.value[id]) verkiezingId.value = id
  }

  /** Verkiezingen van oud naar nieuw. */
  const verkiezingen = computed<VerkiezingRegel[]>(() => manifest.value?.verkiezingen ?? [])
  const verkiezing = computed(() => verkiezingen.value.find((v) => v.id === verkiezingId.value) ?? null)
  const uitslag = computed<Uitslag | null>(() => (verkiezingId.value ? uitslagen.value[verkiezingId.value] ?? null : null))
  const vorige = computed(() => {
    const regel = verkiezingId.value ? vorigeVanSoort(verkiezingen.value, verkiezingId.value) : null
    return regel ? { regel, id: regel.id, uitslag: uitslagen.value[regel.id] } : null
  })
  const partijen = computed(() => new Map<string, Partij>((manifest.value?.partijen ?? []).map((p) => [p.id, p])))
  const buurtnaam = computed(() => new Map((manifest.value?.buurten ?? []).map((b) => [b.code, b.naam])))

  return { slug, manifest, uitslagen, bezig, fout, verkiezingId, verkiezingen, verkiezing, uitslag, vorige, partijen, buurtnaam, kies, kiesVerkiezing }
})
