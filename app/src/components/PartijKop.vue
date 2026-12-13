<script setup lang="ts">
import { Lock } from '@lucide/vue'
import { computed } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import type { Partijfout } from '../lib/partijdata.ts'
import { isVooruitblik } from '../lib/toegang.ts'
import { useGemeente } from '../stores/gemeente.ts'
import { useSessie } from '../stores/sessie.ts'

// De kop van de pagina's voor campagneplanning (kansenkaart, wijkduiding):
// titel, voor welke partij, en wat er aan de hand is als de server de gegevens
// niet geeft. Uitslagen, ook per kandidaat, zijn openbaar en gebruiken dit niet.
const props = defineProps<{ titel: string; partij: string; fout: Partijfout | null; bezig: boolean }>()
const winkel = useGemeente()
const sessie = useSessie()
const route = useRoute()
const router = useRouter()

const partijnaam = computed(() => winkel.partijen.get(props.partij)?.naam ?? props.partij)
// Ook de aangekondigde samenvoeging waar de eigen partij in opgaat staat erbij.
// Die kaart is een optelsom van lijsten die apart meededen, en zo heet ze ook
// in de kiezer: wie haar kiest moet niet denken dat het een uitslag is.
const keuzes = computed(() => (winkel.manifest ? sessie.partijenIn(winkel.manifest) : []).map((p) => ({
  id: p.id, naam: winkel.manifest && isVooruitblik(winkel.manifest, p) ? `${p.naam} · vooruitblik` : p.naam,
})))
const vooruitblik = computed(() => {
  const p = winkel.partijen.get(props.partij)
  return !!p && !!winkel.manifest && isVooruitblik(winkel.manifest, p)
})
function kies(id: string) {
  router.push({ name: route.name as string, params: { ...route.params, partij: id } })
}
</script>

<template>
  <div class="partijkop">
    <div>
      <h1 class="section-title">{{ titel }}: {{ partijnaam }}</h1>
      <p class="section-sub"><slot /></p>
    </div>
    <div class="merken">
      <span v-if="vooruitblik" class="badge">Vooruitblik: nog geen gezamenlijke lijst</span>
      <span class="badge"><Lock :size="12" aria-hidden="true" /> Campagne: alleen voor ingelogde partijen</span>
    </div>
  </div>
  <div v-if="keuzes.length > 1" class="filterrij geen-druk">
    <div class="veld">
      <label for="partijkiezer">Partij</label>
      <select id="partijkiezer" :value="partij" @change="kies(($event.target as HTMLSelectElement).value)">
        <option v-for="p in keuzes" :key="p.id" :value="p.id">{{ p.naam }}</option>
      </select>
    </div>
  </div>

  <p v-if="bezig" class="gedempt" role="status" style="margin-top: 16px">Gegevens laden…</p>
  <div v-else-if="fout === 'login'" class="card" role="alert" style="margin-top: 16px">
    <h2>Log in om dit te zien</h2>
    <p class="toelichting">
      De kansenkaart en de wijkduiding zijn campagneplanning van een partij en vragen een account.
      Alle uitslagen, ook de stemmen per kandidaat, zijn zonder account te zien.
    </p>
    <p style="margin-top: 12px">
      <RouterLink :to="{ path: '/login', query: { terug: route.fullPath } }">Inloggen</RouterLink>
      <template v-if="winkel.manifest"> · <RouterLink :to="{ name: 'uitslag', params: { gemeente: winkel.manifest.slug } }">Naar de uitslagen van {{ winkel.manifest.naam }}</RouterLink></template>
    </p>
  </div>
  <div v-else-if="fout === 'toegang'" class="card" role="alert" style="margin-top: 16px">
    <h2>Geen toegang</h2>
    <p class="toelichting">Je account geeft geen toegang tot de campagneplanning van {{ partijnaam }} in {{ winkel.manifest?.naam }}. De uitslagen zijn voor iedereen te zien.</p>
  </div>
  <div v-else-if="fout === 'ontbreekt'" class="card" role="alert" style="margin-top: 16px">
    <h2>Geen gegevens voor deze partij</h2>
    <p class="toelichting">
      De kansenkaart en de wijkduiding bestaan voor partijen die aan de laatste raadsverkiezing in {{ winkel.manifest?.naam }} met een eigen lijst meededen,
      en voor partijen die hebben aangekondigd samen te gaan.
    </p>
  </div>
  <p v-else-if="fout" class="melding" role="alert" style="margin-top: 16px">De gegevens konden niet worden geladen. Probeer het later opnieuw.</p>
</template>

<style scoped>
.partijkop { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 16px; }
.merken { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.merken .badge { gap: 5px; }
</style>
