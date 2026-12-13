<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { basisopties, Chart, PUNTEN, STREPEN } from '../lib/grafiek.ts'
import { leesbaarOp } from '../lib/kleur.ts'
import { token, useThema } from '../stores/thema.ts'

// Verloop over verkiezingen. Elke reeks krijgt naast haar kleur een eigen
// streeppatroon en punt, en onder de grafiek hoort altijd de tabel te staan.
export interface Reeks { sleutel: string; naam: string; kleur: string; waarden: (number | null)[] }

const props = defineProps<{ labels: string[]; reeksen: Reeks[]; eenheid?: string; beschrijving: string; vanafNul?: boolean }>()
const doek = ref<HTMLCanvasElement | null>(null)
const thema = useThema()
let grafiek: Chart | null = null

function teken() {
  if (!doek.value) return
  grafiek?.destroy()
  const opties = basisopties()
  const eenheid = props.eenheid ?? '%'
  const vlak = token('--surface')
  grafiek = new Chart(doek.value, {
    type: 'line',
    data: {
      labels: props.labels,
      datasets: props.reeksen.map((reeks, i) => ({
        label: reeks.naam,
        data: reeks.waarden,
        borderColor: leesbaarOp(reeks.kleur, vlak),
        backgroundColor: leesbaarOp(reeks.kleur, vlak),
        borderWidth: 2,
        borderDash: STREPEN[i % STREPEN.length],
        pointStyle: PUNTEN[i % PUNTEN.length],
        pointRadius: 4,
        pointHoverRadius: 6,
        pointBorderColor: vlak,
        pointBorderWidth: 1.5,
        tension: 0,
        // Een partij die een keer niet meedeed laat een gat: dat ís de informatie.
        spanGaps: false,
      })),
    },
    options: {
      ...opties,
      plugins: {
        ...opties.plugins,
        legend: { ...opties.plugins!.legend, display: props.reeksen.length > 1 },
        tooltip: {
          ...opties.plugins!.tooltip,
          itemSort: (a, b) => (b.parsed.y ?? 0) - (a.parsed.y ?? 0),
          callbacks: { label: (item) => ` ${item.dataset.label}: ${(item.parsed.y ?? 0).toLocaleString('nl-NL', { maximumFractionDigits: 1 })}${eenheid}` },
        },
      },
      scales: {
        x: opties.scales!.x,
        y: {
          ...opties.scales!.y,
          beginAtZero: props.vanafNul ?? true,
          ticks: { ...(opties.scales!.y as { ticks: object }).ticks, callback: (waarde) => `${Number(waarde).toLocaleString('nl-NL')}${eenheid}` },
        },
      },
    },
  })
}

onMounted(teken)
onBeforeUnmount(() => grafiek?.destroy())
watch(() => [props.labels, props.reeksen, props.eenheid, thema.versie], teken)
</script>

<template>
  <div class="grafiek"><canvas ref="doek" role="img" :aria-label="beschrijving"></canvas></div>
</template>

<style scoped>
.grafiek { position: relative; height: 360px; margin-top: 12px; }
@media (max-width: 700px) { .grafiek { height: 300px; } }
</style>
