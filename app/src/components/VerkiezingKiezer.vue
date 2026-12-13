<script setup lang="ts">
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { computed } from 'vue'
import type { Soort } from '../lib/soorten.ts'
import { useGemeente } from '../stores/gemeente.ts'

// Eén kiezer voor alle pagina's: wat je hier kiest blijft staan als je naar
// een andere pagina gaat.
const props = defineProps<{ alleen?: Soort }>()
const winkel = useGemeente()

const keuzes = computed(() =>
  [...winkel.verkiezingen].filter((v) => !props.alleen || v.soort === props.alleen).reverse(),
)
const plek = computed(() => keuzes.value.findIndex((v) => v.id === winkel.verkiezingId))
// De lijst loopt van nieuw naar oud: 'vorige' is dus één verder in de lijst.
const ouder = computed(() => keuzes.value[plek.value + 1])
const nieuwer = computed(() => (plek.value > 0 ? keuzes.value[plek.value - 1] : undefined))
</script>

<template>
  <div class="veld">
    <label for="verkiezingkiezer">Verkiezing</label>
    <div class="rij">
      <button class="knop" type="button" :disabled="!ouder" @click="winkel.kiesVerkiezing(ouder?.id)" aria-label="Eerdere verkiezing" title="Eerdere verkiezing">
        <ChevronLeft :size="16" aria-hidden="true" />
      </button>
      <select id="verkiezingkiezer" :value="winkel.verkiezingId" @change="winkel.kiesVerkiezing(($event.target as HTMLSelectElement).value)">
        <option v-for="v in keuzes" :key="v.id" :value="v.id">{{ v.naam }}</option>
      </select>
      <button class="knop" type="button" :disabled="!nieuwer" @click="winkel.kiesVerkiezing(nieuwer?.id)" aria-label="Latere verkiezing" title="Latere verkiezing">
        <ChevronRight :size="16" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.rij { display: flex; gap: 4px; }
.rij .knop { padding: 6px 8px; }
select { min-width: 200px; }
</style>
