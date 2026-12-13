<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { laadIndex } from '../lib/data.ts'
import { getal } from '../lib/opmaak.ts'
import type { GemeenteIngang } from '../lib/soorten.ts'

const gemeenten = ref<GemeenteIngang[]>([])
const zoek = ref('')
const fout = ref<string | null>(null)
const geladen = ref(false)

onMounted(async () => {
  try { gemeenten.value = (await laadIndex()).gemeenten } catch (e) { fout.value = e instanceof Error ? e.message : String(e) }
  geladen.value = true
})

const gevonden = computed(() => {
  const term = zoek.value.trim().toLowerCase()
  return term ? gemeenten.value.filter((g) => g.naam.toLowerCase().includes(term)) : gemeenten.value
})
const jaren = (g: GemeenteIngang) => {
  const j = g.verkiezingen.map((v) => Number(v.slice(2))).sort((a, b) => a - b)
  return j.length ? `${j[0]}–${j[j.length - 1]}` : ''
}
</script>

<template>
  <div class="pagina">
    <h1 class="section-title">Hoe stemde jouw gemeente?</h1>
    <p class="section-sub">
      Uitslagen van alle verkiezingen sinds 2010, per stembureau en per buurt, en van raadsverkiezingen ook per
      kandidaat, rechtstreeks uit de officiële bestanden van de Kiesraad. Alle uitslagen zijn zonder account te zien.
      Kies een gemeente.
    </p>

    <div class="filterrij">
      <div class="veld">
        <label for="zoek">Zoek een gemeente</label>
        <input id="zoek" v-model="zoek" type="search" placeholder="Naam van de gemeente" autocomplete="off" />
      </div>
    </div>

    <p v-if="fout" class="melding" role="alert">{{ fout }}</p>
    <p v-else-if="geladen && !gevonden.length" class="gedempt" style="margin-top: 16px">
      Geen gemeente gevonden. Het dashboard bevat nu {{ gemeenten.length }} {{ gemeenten.length === 1 ? 'gemeente' : 'gemeenten' }}; meer volgen.
    </p>
    <ul class="gemeenten">
      <li v-for="g in gevonden" :key="g.slug">
        <RouterLink class="card gemeente" :to="{ name: 'uitslag', params: { gemeente: g.slug } }">
          <h2>{{ g.naam }}</h2>
          <dl>
            <div><dt>Inwoners</dt><dd>{{ getal(g.inwoners) }}</dd></div>
            <div><dt>Raadszetels</dt><dd>{{ getal(g.zetels) }}</dd></div>
            <div><dt>Verkiezingen</dt><dd>{{ g.verkiezingen.length }} ({{ jaren(g) }})</dd></div>
          </dl>
        </RouterLink>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.gemeenten { list-style: none; margin: 20px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
.gemeente { display: block; text-decoration: none; }
.gemeente:hover { border-color: var(--border-sterk); background: var(--surface2); }
.gemeente h2 { font-size: 18px; }
dl { margin: 10px 0 0; display: grid; gap: 2px; }
dl div { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; }
dt { color: var(--text-muted); }
dd { margin: 0; font-variant-numeric: tabular-nums; }
input[type="search"] { min-width: 280px; }
</style>
