<script setup lang="ts">
import { Info, TriangleAlert } from '@lucide/vue'
import type { Aantekening } from '../lib/soorten.ts'

// Wat er met de brongegevens aan de hand is, hoort zichtbaar bij het cijfer:
// een herstelde bronfout of een geloote zetel mag de lezer niet ontgaan.
defineProps<{ aantekeningen?: Aantekening[] }>()
const ernstig = (soort: string) => soort.startsWith('bronfout') || soort.startsWith('afwijking') || soort === 'onbruikbaar' || soort === 'ontbreekt'
</script>

<template>
  <div v-for="(a, i) in aantekeningen ?? []" :key="i" class="melding" :class="{ info: !ernstig(a.soort) }" role="note">
    <TriangleAlert v-if="ernstig(a.soort)" :size="16" aria-hidden="true" />
    <Info v-else :size="16" aria-hidden="true" />
    <span>{{ a.tekst }}</span>
  </div>
</template>
