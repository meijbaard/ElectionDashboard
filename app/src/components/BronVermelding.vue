<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { laadBronnen } from '../lib/data.ts'
import type { Bron } from '../lib/soorten.ts'

// Onder elke pagina: waar de cijfers vandaan komen.
const props = defineProps<{ bronnen: string[]; extra?: string }>()
const gevonden = ref<Bron[]>([])
onMounted(async () => {
  try {
    const alle = (await laadBronnen()).bronnen
    gevonden.value = props.bronnen.map((id) => alle.find((b) => b.id === id)).filter((b): b is Bron => !!b)
  } catch { /* zonder bronnenlijst blijft de vermelding leeg; de pagina werkt */ }
})
</script>

<template>
  <p class="bron">
    <strong>Bron:</strong>{{ ' ' }}
    <template v-for="(bron, i) in gevonden" :key="bron.id">
      <a :href="bron.url" target="_blank" rel="noopener">{{ bron.naam }}</a><span v-if="i < gevonden.length - 1">; </span>
    </template>
    <span v-if="extra">. {{ extra }}</span>
    {{ ' · ' }}<RouterLink to="/over">Uitleg en kanttekeningen</RouterLink>
  </p>
</template>

<style scoped>
.bron { margin-top: 20px; font-size: 12.5px; color: var(--text-muted); }
</style>
