<script setup lang="ts">
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { GebiedFeature, Punt } from '../lib/soorten.ts'
import { token, useThema } from '../stores/thema.ts'

// De kaart van de gemeente: buurten als vlakken, stembureaus als punten.
// Ondergrond: de grijze BRT-kaart van PDOK. Leaflet komt uit het eigen
// bouwsel, niet van een CDN.
export interface Vulling {
  kleur: string | null
  /** De buurt heeft geen eigen stembureau: lichter en met een stippelrand. */
  afgeleid?: boolean
  /** Wat de zwevende tekst laat zien. */
  tekst: string
}
export interface Kaartpunt { id: string; punt: Punt; naam: string; gewoon: boolean }

const props = defineProps<{
  gebieden: GebiedFeature[]
  vulling: Record<string, Vulling>
  punten: Kaartpunt[]
  gekozen: string | null
}>()
const emit = defineEmits<{ kies: [code: string | null] }>()

const houder = ref<HTMLDivElement | null>(null)
const thema = useThema()
let kaart: L.Map | null = null
let vlakken: L.GeoJSON | null = null
let puntenlaag: L.LayerGroup | null = null
const lagen = new Map<string, L.Path>()

function stijl(code: string): L.PathOptions {
  const v = props.vulling[code]
  const gekozen = props.gekozen === code
  return {
    fillColor: v?.kleur ?? token('--geen-data'),
    fillOpacity: v?.kleur ? (v.afgeleid ? 0.45 : 0.85) : 0.5,
    color: gekozen ? token('--text') : token('--surface'),
    weight: gekozen ? 3 : 1,
    dashArray: v?.afgeleid && !gekozen ? '4 3' : undefined,
  }
}

function herteken() {
  for (const [code, laag] of lagen) {
    laag.setStyle(stijl(code))
    laag.setTooltipContent(props.vulling[code]?.tekst ?? '')
  }
  const gekozen = props.gekozen ? lagen.get(props.gekozen) : null
  gekozen?.bringToFront()
}

function tekenPunten() {
  if (!kaart) return
  puntenlaag?.remove()
  puntenlaag = L.layerGroup()
  for (const punt of props.punten) {
    // Een gewoon stembureau is een gevulde stip, een bijzonder een open ring:
    // het verschil is ook zonder kleur te zien.
    L.circleMarker([punt.punt[1], punt.punt[0]], {
      radius: 5, weight: 2, color: token('--text'),
      fillColor: punt.gewoon ? token('--text') : token('--surface'), fillOpacity: 1,
    }).bindTooltip(punt.naam).addTo(puntenlaag)
  }
  puntenlaag.addTo(kaart)
}

function bouw() {
  if (!houder.value) return
  kaart = L.map(houder.value, { scrollWheelZoom: false, attributionControl: true, zoomSnap: 0.25 })
  kaart.attributionControl.setPrefix(false)
  L.tileLayer('https://service.pdok.nl/brt/achtergrondkaart/wmts/v2_0/grijs/EPSG:3857/{z}/{x}/{y}.png', {
    minZoom: 9, maxZoom: 18, attribution: 'Kaart: <a href="https://www.pdok.nl">PDOK</a> / Kadaster · grenzen: CBS',
  }).addTo(kaart)
  vlakken = L.geoJSON({ type: 'FeatureCollection', features: props.gebieden } as GeoJSON.FeatureCollection, {
    style: (feature) => stijl(feature?.properties.code),
    onEachFeature: (feature, laag) => {
      const code = feature.properties.code as string
      lagen.set(code, laag as L.Path)
      laag.bindTooltip(props.vulling[code]?.tekst ?? feature.properties.naam, { sticky: true })
      laag.on('click', () => emit('kies', props.gekozen === code ? null : code))
    },
  }).addTo(kaart)
  kaart.fitBounds(vlakken.getBounds(), { padding: [12, 12] })
  tekenPunten()
}

onMounted(bouw)
onBeforeUnmount(() => { kaart?.remove(); kaart = null; lagen.clear() })
watch(() => [props.vulling, props.gekozen, thema.versie], herteken, { deep: false })
watch(() => [props.punten, thema.versie], tekenPunten)
watch(() => props.gebieden, () => { kaart?.remove(); lagen.clear(); bouw() })
</script>

<template>
  <div ref="houder" class="kaart" role="application" aria-label="Kaart van de buurten; dezelfde cijfers staan in de tabel onder de kaart"></div>
</template>

<style scoped>
.kaart { height: 520px; border-radius: var(--hoek); border: 1px solid var(--border); background: var(--surface2); z-index: 0; }
@media (max-width: 700px) { .kaart { height: 380px; } }
</style>

<style>
/* De ondergrond is een lichte kaart; in het donkere thema keren we haar om. */
:root:not([data-theme="light"]) .kaart .leaflet-tile-pane { filter: invert(1) hue-rotate(180deg) brightness(0.85) contrast(0.9); }
@media (prefers-color-scheme: light) {
  :root:not([data-theme="dark"]) .kaart .leaflet-tile-pane { filter: none; }
}
.kaart .leaflet-tooltip {
  background: var(--surface); color: var(--text); border: 1px solid var(--border-sterk); border-radius: var(--hoek-sm);
  box-shadow: none; font: inherit; font-size: 12.5px; white-space: pre-line;
}
.kaart .leaflet-tooltip::before { display: none; }
.kaart .leaflet-control-attribution { background: color-mix(in srgb, var(--surface) 85%, transparent); color: var(--text-muted); font-size: 11px; }
.kaart .leaflet-control-attribution a { color: var(--text-muted); }
.kaart .leaflet-bar a { background: var(--surface); color: var(--text); border-color: var(--border); }
.kaart .leaflet-bar a:hover { background: var(--hover); }
.kaart .leaflet-interactive:focus { outline: none; }
</style>
