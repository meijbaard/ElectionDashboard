// Chart.js in de huisstijl: kleuren komen uit de ontwerptokens, zodat een
// grafiek meegaat met licht en donker. Alleen wat we gebruiken wordt
// geregistreerd; de rest van Chart.js komt niet in het bouwsel.

import {
  Chart, Filler, Legend, LinearScale, LineController, LineElement, CategoryScale, PointElement,
  ScatterController, Tooltip, type ChartOptions,
} from 'chart.js'
import { token } from '../stores/thema.ts'

Chart.register(LineController, ScatterController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Legend, Filler)

export { Chart }

// Tweede drager naast kleur: elke reeks een eigen streeppatroon en punt.
export const STREPEN: number[][] = [[], [7, 4], [2, 3], [10, 3, 2, 3], [1, 4], [12, 4], [4, 2], [8, 2, 2, 2]]
// Alleen gevulde vormen: een kruis of ster bestaat uit lijnen en valt weg tegen de rand om elk punt.
export const PUNTEN = ['circle', 'rect', 'triangle', 'rectRot', 'rectRounded'] as const

/** Gedeelde opmaak: dunne lijnen, een rooster dat wijkt, tekst in de tekstkleur. */
export function basisopties(): ChartOptions {
  const tekst = token('--text')
  const gedempt = token('--text-muted')
  const rand = token('--border')
  return {
    responsive: true,
    locale: 'nl-NL',
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { position: 'bottom', align: 'start', labels: { color: tekst, usePointStyle: true, boxWidth: 8, boxHeight: 8, padding: 14, font: { size: 12 } } },
      tooltip: {
        backgroundColor: token('--surface'), titleColor: tekst, bodyColor: tekst, borderColor: token('--border-sterk'),
        borderWidth: 1, cornerRadius: 4, padding: 10, usePointStyle: true, boxPadding: 4,
      },
    },
    scales: {
      x: { grid: { display: false }, border: { color: rand }, ticks: { color: gedempt, font: { size: 11 } } },
      y: { grid: { color: rand, lineWidth: 1 }, border: { display: false }, ticks: { color: gedempt, font: { size: 11 } } },
    },
  }
}
