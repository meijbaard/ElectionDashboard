<script setup lang="ts">
import type { Plugin } from 'chart.js'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { basisopties, Chart } from '../lib/grafiek.ts'
import { token, useThema } from '../stores/thema.ts'

// Twee kenmerken van buurten tegen elkaar uitgezet. Eén reeks, één kleur;
// de namen staan bij de punten, want een punt zonder naam zegt niets.
export interface Spreidpunt { sleutel: string; naam: string; x: number; y: number }

const props = defineProps<{ punten: Spreidpunt[]; xTitel: string; yTitel: string; beschrijving: string }>()
const doek = ref<HTMLCanvasElement | null>(null)
const thema = useThema()
let grafiek: Chart | null = null

const namen: Plugin<'scatter'> = {
  id: 'namen',
  afterDatasetsDraw(chart) {
    const { ctx } = chart
    ctx.save()
    ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    ctx.fillStyle = token('--text-muted')
    ctx.textBaseline = 'middle'
    const bezet: { x: number; y: number; b: number }[] = []
    chart.getDatasetMeta(0).data.forEach((element, i) => {
      const naam = props.punten[i]?.naam ?? ''
      const breedte = ctx.measureText(naam).width
      const rechts = element.x + 9 + breedte < chart.chartArea.right
      const x = rechts ? element.x + 9 : element.x - 9 - breedte
      // Een naam die over een andere heen zou vallen blijft weg; de tabel en de zwevende tekst hebben hem nog.
      if (bezet.some((b) => Math.abs(b.y - element.y) < 12 && x < b.x + b.b && b.x < x + breedte)) return
      bezet.push({ x, y: element.y, b: breedte })
      ctx.fillText(naam, x, element.y)
    })
    ctx.restore()
  },
}

function teken() {
  if (!doek.value) return
  grafiek?.destroy()
  const opties = basisopties()
  const as = (titel: string, basis: object) => ({ ...basis, title: { display: true, text: titel, color: token('--text-muted'), font: { size: 11 } } })
  grafiek = new Chart(doek.value, {
    type: 'scatter',
    data: { datasets: [{ data: props.punten.map((p) => ({ x: p.x, y: p.y })), backgroundColor: token('--serie-1'), borderColor: token('--surface'), borderWidth: 2, pointRadius: 6, pointHoverRadius: 8 }] },
    options: {
      ...opties,
      interaction: { mode: 'nearest', intersect: false },
      plugins: {
        ...opties.plugins,
        legend: { display: false },
        tooltip: {
          ...opties.plugins!.tooltip,
          callbacks: {
            title: (items) => props.punten[items[0].dataIndex]?.naam ?? '',
            label: (item) => [`${props.xTitel}: ${item.parsed.x?.toLocaleString('nl-NL')}`, `${props.yTitel}: ${item.parsed.y?.toLocaleString('nl-NL', { maximumFractionDigits: 1 })}`],
          },
        },
      },
      scales: {
        x: as(props.xTitel, { ...opties.scales!.x, type: 'linear', grid: { color: token('--border') } }),
        y: as(props.yTitel, opties.scales!.y as object),
      },
    },
    plugins: [namen],
  })
}

onMounted(teken)
onBeforeUnmount(() => grafiek?.destroy())
watch(() => [props.punten, props.xTitel, props.yTitel, thema.versie], teken)
</script>

<template>
  <div class="grafiek"><canvas ref="doek" role="img" :aria-label="beschrijving"></canvas></div>
</template>

<style scoped>
.grafiek { position: relative; height: 380px; margin-top: 12px; }
</style>
