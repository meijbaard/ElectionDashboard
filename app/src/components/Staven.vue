<script setup lang="ts">
import { computed } from 'vue'

// Gerangschikte liggende staven: de vorm om delen met elkaar te vergelijken.
// De naam en het getal staan er altijd bij; de kleur helpt herkennen maar
// draagt de betekenis nooit alleen.
export interface Staaf {
  sleutel: string
  naam: string
  sub?: string
  /** De lengte van de staaf, in dezelfde eenheid als `max`. */
  waarde: number
  kleur: string
  /** Wat er rechts staat (bv. '23,4%'). */
  tekst: string
  /** Tweede kolom rechts, bv. het verschil met de vorige keer. */
  extra?: string
  extraKlasse?: string
  /** Een dun streepje op de staaf, bv. het gemeentegemiddelde. */
  merk?: number
}

/**
 * `rondNul`: voor een verschil dat beide kanten op kan. De staven groeien dan
 * vanuit een middenlijn naar links (min) of rechts (plus), op één schaal.
 */
const props = defineProps<{ staven: Staaf[]; max?: number; merkUitleg?: string; gekozen?: string | null; kiesbaar?: boolean; rondNul?: boolean }>()
const emit = defineEmits<{ kies: [sleutel: string] }>()
const top = computed(() => props.max ?? Math.max(...props.staven.map((s) => (props.rondNul ? Math.abs(s.waarde) : Math.max(s.waarde, s.merk ?? 0))), 0.0001))
const breedte = (waarde: number) => `${Math.max(0, Math.min(100, (waarde / top.value) * 100))}%`
const vulstijl = (staaf: Staaf) => {
  if (!props.rondNul) return { width: breedte(staaf.waarde), background: staaf.kleur }
  const helft = Math.min(50, (Math.abs(staaf.waarde) / top.value) * 50)
  return { width: `${helft}%`, left: staaf.waarde < 0 ? `${50 - helft}%` : '50%', background: staaf.kleur }
}
const heeftExtra = computed(() => props.staven.some((s) => s.extra !== undefined))
</script>

<template>
  <ul class="staven" :class="{ 'met-extra': heeftExtra }">
    <li
      v-for="staaf in staven" :key="staaf.sleutel" class="staaf"
      :class="{ gekozen: gekozen === staaf.sleutel, kiesbaar }"
      :tabindex="kiesbaar ? 0 : undefined" :role="kiesbaar ? 'button' : undefined"
      @click="kiesbaar && emit('kies', staaf.sleutel)"
      @keydown.enter="kiesbaar && emit('kies', staaf.sleutel)"
      :title="staaf.merk !== undefined && merkUitleg ? merkUitleg : undefined"
    >
      <span class="naam">
        <span class="hoofd">{{ staaf.naam }}</span>
        <span v-if="staaf.sub" class="sub">{{ staaf.sub }}</span>
      </span>
      <span class="baan" aria-hidden="true">
        <span class="vulling" :class="{ 'rond-nul': rondNul }" :style="vulstijl(staaf)"></span>
        <span v-if="rondNul" class="nullijn"></span>
        <span v-if="staaf.merk !== undefined" class="merk" :style="{ left: breedte(staaf.merk) }"></span>
      </span>
      <span class="tekst">{{ staaf.tekst }}</span>
      <span v-if="heeftExtra" class="extra" :class="staaf.extraKlasse">{{ staaf.extra }}</span>
    </li>
  </ul>
</template>

<style scoped>
.staven { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 2px; }
.staaf {
  display: grid; grid-template-columns: minmax(90px, 210px) minmax(60px, 1fr) 64px; gap: 12px;
  align-items: center; padding: 5px 6px; border-radius: var(--hoek-sm);
}
.met-extra .staaf { grid-template-columns: minmax(90px, 210px) minmax(60px, 1fr) 64px 56px; }
.staaf.kiesbaar { cursor: pointer; }
.staaf.kiesbaar:hover { background: var(--surface2); }
.staaf.gekozen { background: var(--surface2); outline: 1px solid var(--border-sterk); }
.naam { min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
.hoofd { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sub { font-size: 11.5px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.baan { position: relative; height: 12px; background: var(--surface2); border-radius: var(--hoek-sm); }
.vulling { position: absolute; inset: 0 auto 0 0; border-radius: var(--hoek-sm); min-width: 2px; }
.vulling.rond-nul { right: auto; min-width: 1px; }
.nullijn { position: absolute; left: 50%; top: -3px; bottom: -3px; width: 1px; background: var(--border-sterk); }
.merk { position: absolute; top: -3px; bottom: -3px; width: 2px; background: var(--text); box-shadow: 0 0 0 1px var(--surface); }
.tekst, .extra { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.extra { font-size: 12.5px; color: var(--text-muted); }
.extra.plus { color: var(--green); }
.extra.min { color: var(--red); }
@media (max-width: 560px) {
  .staaf, .met-extra .staaf { grid-template-columns: minmax(0, 1fr) 60px 50px; }
  .baan { grid-column: 1 / -1; grid-row: 2; height: 8px; }
  .staaf:not(.met-extra .staaf) { grid-template-columns: minmax(0, 1fr) 60px; }
}
</style>
