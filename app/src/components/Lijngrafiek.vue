<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { basisopties, Chart, PUNTEN, STREPEN } from '../lib/grafiek.ts'
import { leesbaarOp, meng } from '../lib/kleur.ts'
import { token, useThema } from '../stores/thema.ts'

// Verloop over verkiezingen. Elke reeks krijgt naast haar kleur een eigen
// streeppatroon en punt, en onder de grafiek hoort altijd de tabel te staan.
//
// Een gestreepte reeks is een vergelijkingslijn bij een gewone reeks (de
// landelijke lijn naast die van de gemeente), in dezelfde kleur en op dezelfde
// as. Ze moet zonder kleur te onderscheiden zijn van de gewone: daarom dunner,
// lichter, altijd hetzelfde fijne streepje en zonder punten. Zijn er
// vergelijkingslijnen, dan zijn de gewone lijnen doorgetrokken (de vorm van het
// punt onderscheidt dan de partijen); anders is 'gestreept' geen eenduidig
// teken meer. In de legenda staat een vergelijkingslijn als streepje, niet als punt.
export interface Reeks { sleutel: string; naam: string; kleur: string; waarden: (number | null)[]; gestreept?: boolean }

const VERGELIJKSTREEP = [3, 3]

const props = defineProps<{ labels: string[]; reeksen: Reeks[]; eenheid?: string; beschrijving: string; vanafNul?: boolean }>()
// Wie de grafiek niet ziet, moet ook weten welke lijnen vergelijkingslijnen zijn.
const volledigeBeschrijving = computed(() => {
  const gestreept = props.reeksen.filter((r) => r.gestreept).map((r) => r.naam)
  if (!gestreept.length) return props.beschrijving
  return `${props.beschrijving}. De dunne gestreepte lijnen zonder punten (${gestreept.join(', ')}) zijn vergelijkingslijnen in de kleur van hun partij; de doorgetrokken lijnen met punten zijn de eigen cijfers.`
})
const doek = ref<HTMLCanvasElement | null>(null)
const thema = useThema()
let grafiek: Chart | null = null

function teken() {
  if (!doek.value) return
  grafiek?.destroy()
  const opties = basisopties()
  const eenheid = props.eenheid ?? '%'
  const vlak = token('--surface')
  const gewoon = props.reeksen.filter((r) => !r.gestreept)
  const metVergelijking = gewoon.length < props.reeksen.length
  grafiek = new Chart(doek.value, {
    type: 'line',
    data: {
      labels: props.labels,
      datasets: props.reeksen.map((reeks) => {
        const kleur = leesbaarOp(reeks.kleur, vlak)
        const gemeen = {
          label: reeks.naam, data: reeks.waarden, tension: 0,
          // Een partij die een keer niet meedeed laat een gat: dat ís de informatie.
          spanGaps: false,
        }
        if (reeks.gestreept) {
          // Voor een derde naar de achtergrond gemengd: de lijn wijkt voor de gewone reeksen zonder weg te vallen.
          return {
            ...gemeen, borderColor: meng(kleur, vlak, 0.3), backgroundColor: kleur, borderWidth: 1.5, borderDash: VERGELIJKSTREEP,
            pointStyle: 'line' as const, pointRadius: 0, pointHitRadius: 6, pointHoverRadius: 3, pointBorderColor: kleur,
          }
        }
        // Patroon en punt tellen alleen de gewone reeksen: een vergelijkingslijn erbij of eraf verandert de rest niet.
        const i = gewoon.indexOf(reeks)
        return {
          ...gemeen, borderColor: kleur, backgroundColor: kleur, borderWidth: 2,
          borderDash: metVergelijking ? [] : STREPEN[i % STREPEN.length], pointStyle: PUNTEN[i % PUNTEN.length],
          pointRadius: 4, pointHoverRadius: 6, pointBorderColor: vlak, pointBorderWidth: 1.5,
        }
      }),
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
  <div class="grafiek"><canvas ref="doek" role="img" :aria-label="volledigeBeschrijving"></canvas></div>
</template>

<style scoped>
.grafiek { position: relative; height: 360px; margin-top: 12px; }
@media (max-width: 700px) { .grafiek { height: 300px; } }
</style>
