<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { laadIndex } from '../lib/data.ts'
import { PAGINAS } from '../lib/paginas.ts'
import type { GemeenteIngang } from '../lib/soorten.ts'
import { useGemeente } from '../stores/gemeente.ts'

const props = defineProps<{ gemeente: string }>()
const winkel = useGemeente()
const route = useRoute()
const router = useRouter()
const gemeenten = ref<GemeenteIngang[]>([])
const klaar = ref(false)

onMounted(async () => {
  klaar.value = true
  try { gemeenten.value = (await laadIndex()).gemeenten } catch { /* de kiezer blijft dan leeg; de pagina werkt */ }
})

watch(() => props.gemeente, (slug) => winkel.kies(slug, route.query.v as string | undefined), { immediate: true })

// Het adres volgt de keuze, de keuze volgt het adres (terug-knop).
watch(() => route.query.v, (v) => winkel.kiesVerkiezing(v as string | undefined))
watch(() => winkel.verkiezingId, (id) => {
  if (id && route.query.v !== id && winkel.manifest) router.replace({ query: { ...route.query, v: id } })
})

const paginas = computed(() => PAGINAS.filter((p) => p.toegang === 'openbaar'))
function naarGemeente(slug: string) {
  router.push({ name: (route.name as string) ?? 'uitslag', params: { gemeente: slug } })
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
.menu-item:hover { color: var(--text); background: var(--hover); }
.menu-item.router-link-exact-active { color: var(--text); border-bottom-color: var(--accent); font-weight: 600; }
</style>
