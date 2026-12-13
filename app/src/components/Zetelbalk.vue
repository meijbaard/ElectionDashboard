<script setup lang="ts">
import { computed } from 'vue'
import { tekstOp } from '../lib/kleur.ts'

// De raad als één balk: elk blok een partij, de breedte het aantal zetels.
// Het getal staat in het blok waar het past; de namen staan in de legenda
// eronder, zodat kleur nooit de enige drager is.
export interface Zetelblok { sleutel: string; naam: string; kort: string; kleur: string; zetels: number }

const props = defineProps<{ blokken: Zetelblok[]; totaal: number; label: string }>()
const zichtbaar = computed(() => props.blokken.filter((b) => b.zetels > 0).sort((a, b) => b.zetels - a.zetels))
const meerderheid = computed(() => Math.floor(props.totaal / 2) + 1)
</script>

<template>
  <figure class="zetelbalk">
    <div class="balk" role="img" :aria-label="label + ': ' + zichtbaar.map((b) => `${b.naam} ${b.zetels}`).join(', ')">
      <div
        v-for="blok in zichtbaar" :key="blok.sleutel" class="blok"
        :style="{ flexGrow: blok.zetels, background: blok.kleur, color: tekstOp(blok.kleur) }"
        :title="`${blok.naam}: ${blok.zetels} ${blok.zetels === 1 ? 'zetel' : 'zetels'}`"
      >
        <span>{{ blok.zetels }}</span>
      </div>
      <div class="helft" aria-hidden="true"></div>
    </div>
    <figcaption>
      <ul class="legenda">
        <li v-for="blok in zichtbaar" :key="blok.sleutel">
          <span class="stip" :style="{ background: blok.kleur }"></span>{{ blok.kort }} <strong>{{ blok.zetels }}</strong>
        </li>
      </ul>
      <span class="gedempt">{{ totaal }} zetels · meerderheid bij {{ meerderheid }}</span>
    </figcaption>
  </figure>
</template>

<style scoped>
.zetelbalk { margin: 18px 0 0; }
.balk { position: relative; display: flex; gap: 2px; height: 44px; }
.blok {
  flex-basis: 0; min-width: 6px; display: flex; align-items: center; justify-content: center;
  font-weight: 700; font-size: 15px; overflow: hidden;
}
.blok:first-child { border-radius: var(--hoek-sm) 0 0 var(--hoek-sm); }
.blok:nth-last-child(2) { border-radius: 0 var(--hoek-sm) var(--hoek-sm) 0; }
/* De helft van de raad: twee streepjes buiten de balk, zodat ze nooit over een getal vallen. */
.helft {
  position: absolute; left: calc(50% - 1px); top: -7px; bottom: -7px; width: 2px;
  background: linear-gradient(to bottom, var(--text) 6px, transparent 6px, transparent calc(100% - 6px), var(--text) calc(100% - 6px));
}
figcaption { display: flex; flex-wrap: wrap; gap: 6px 18px; justify-content: space-between; margin-top: 10px; font-size: 13px; }
.legenda { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 4px 14px; }
.legenda li { display: inline-flex; align-items: center; gap: 6px; }
</style>
