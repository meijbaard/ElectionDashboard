<script setup lang="ts">
import { Lock } from '@lucide/vue'
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { laadIndex } from '../lib/data.ts'
import { PAGINAS } from '../lib/paginas.ts'
import type { GemeenteIngang } from '../lib/soorten.ts'
import { useGemeente } from '../stores/gemeente.ts'
import { useSessie } from '../stores/sessie.ts'

const props = defineProps<{ gemeente: string }>()
const winkel = useGemeente()
const sessie = useSessie()
const route = useRoute()
const router = useRouter()
const gemeenten = ref<GemeenteIngang[]>([])
const klaar = ref(false)

onMounted(async () => {
  klaar.value = true
  try { gemeenten.value = (await laadIndex()).gemeenten } catch { /* de kiezer blijft dan leeg; de pagina werkt */ }
})

watch(() => props.gemeente, async (slug) => {
  await winkel.kies(slug, route.query.v as string | undefined)
  // De winkel onthoudt de verkiezing ook als het adres haar niet noemt (via de
  // startpagina naar een andere gemeente). Dan verandert de keuze niet en zwijgt
  // de watcher hieronder; het adres hoort toch te zeggen wat er in beeld staat.
  if (props.gemeente === slug && winkel.slug === slug && winkel.manifest && winkel.verkiezingId
      && route.query.v !== winkel.verkiezingId) {
    router.replace({ query: { ...route.query, v: winkel.verkiezingId } })
  }
}, { immediate: true })

// Het adres volgt de keuze, de keuze volgt het adres (terug-knop).
watch(() => route.query.v, (v) => winkel.kiesVerkiezing(v as string | undefined))
watch(() => winkel.verkiezingId, (id) => {
  if (id && route.query.v !== id && winkel.manifest) router.replace({ query: { ...route.query, v: id } })
})

const paginas = computed(() => PAGINAS.filter((p) => p.toegang === 'openbaar'))
// Het campagnedeel (kansenkaart, wijkduiding) staat alleen in het menu voor wie
// het mag zien. Wie het adres raadt krijgt de pagina wel, maar geen data: dat
// regelt de server. Al het andere, ook de voorkeurstemmen, is openbaar.
const mijnPartijen = computed(() => (winkel.manifest ? sessie.partijenIn(winkel.manifest) : []))
const partijpaginas = computed(() => (mijnPartijen.value.length ? PAGINAS.filter((p) => p.toegang === 'partij') : []))
const partij = computed(() => {
  const uitAdres = route.params.partij as string | undefined
  return uitAdres && mijnPartijen.value.some((p) => p.id === uitAdres) ? uitAdres : mijnPartijen.value[0]?.id
})
function naarGemeente(slug: string) {
  // Een partij uit de ene gemeente bestaat niet vanzelf in de andere: dan terug naar de uitslag.
  const naam = route.params.partij ? 'uitslag' : (route.name as string) ?? 'uitslag'
  // De gekozen verkiezing blijft in de winkel staan; dan hoort ze ook in het adres te blijven.
  router.push({ name: naam, params: { gemeente: slug }, query: winkel.verkiezingId ? { v: winkel.verkiezingId } : {} })
}
</script>

<template>
  <!-- Bij een onbekende gemeente valt er niets te kiezen of te bladeren: dan blijft alleen de melding over. -->
  <Teleport v-if="klaar && !winkel.fout" to="#kop-midden">
    <label class="alleen-lezer" for="gemeentekiezer">Gemeente</label>
    <select id="gemeentekiezer" :value="gemeente" @change="naarGemeente(($event.target as HTMLSelectElement).value)">
      <option v-if="!gemeenten.some((g) => g.slug === gemeente)" :value="gemeente">{{ winkel.manifest?.naam ?? gemeente }}</option>
      <option v-for="g in gemeenten" :key="g.slug" :value="g.slug">{{ g.naam }}</option>
    </select>
  </Teleport>

  <nav v-if="!winkel.fout" class="menu geen-druk" aria-label="Pagina's">
    <div class="menu-binnen">
      <RouterLink
        v-for="pagina in paginas" :key="pagina.id" class="menu-item"
        :to="{ name: pagina.id, params: { gemeente }, query: winkel.verkiezingId ? { v: winkel.verkiezingId } : {} }"
      >
        <component :is="pagina.icoon" :size="16" aria-hidden="true" />
        {{ pagina.naam }}
      </RouterLink>
      <template v-if="partijpaginas.length && partij">
        <span class="menu-groep" title="Campagneplanning: alleen voor ingelogde partijen"><Lock :size="13" aria-hidden="true" /> Campagne</span>
        <RouterLink
          v-for="pagina in partijpaginas" :key="pagina.id" class="menu-item"
          :to="{ name: pagina.id, params: { gemeente, partij } }"
        >
          <component :is="pagina.icoon" :size="16" aria-hidden="true" />
          {{ pagina.naam }}
        </RouterLink>
      </template>
    </div>
  </nav>

  <div class="pagina">
    <p v-if="winkel.bezig && !winkel.manifest" class="gedempt" role="status">Gegevens laden…</p>
    <div v-else-if="winkel.fout" class="card" role="alert">
      <h2>Deze gemeente staat (nog) niet in het dashboard</h2>
      <p class="toelichting">{{ winkel.fout }}</p>
      <p style="margin-top: 12px"><RouterLink to="/">Kies een andere gemeente</RouterLink></p>
    </div>
    <RouterView v-else-if="winkel.manifest" />
  </div>
</template>

<style scoped>
.menu { background: var(--surface); border-bottom: 1px solid var(--border); }
.menu-binnen { max-width: var(--breedte); margin: 0 auto; padding: 0 12px; display: flex; gap: 2px; overflow-x: auto; }
.menu-item {
  display: inline-flex; align-items: center; gap: 7px; padding: 10px 12px; white-space: nowrap;
  text-decoration: none; color: var(--text-muted); border-bottom: 2px solid transparent;
}
.menu-groep {
  display: inline-flex; align-items: center; gap: 5px; margin-left: 10px; padding: 0 6px 0 14px; white-space: nowrap;
  border-left: 1px solid var(--border); color: var(--text-muted); font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.04em;
}
.menu-item:hover { color: var(--text); background: var(--hover); }
.menu-item.router-link-exact-active { color: var(--text); border-bottom-color: var(--accent); font-weight: 600; }
</style>
