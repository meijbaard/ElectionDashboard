<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BronVermelding from '../components/BronVermelding.vue'
import Lijngrafiek, { type Reeks } from '../components/Lijngrafiek.vue'
import { procent } from '../lib/opmaak.ts'
import type { Soort } from '../lib/soorten.ts'
import { buurtcijfers, opkomst, partijenOpGrootte, reeks } from '../lib/uitslag.ts'
import { useGemeente } from '../stores/gemeente.ts'
import { token, useThema } from '../stores/thema.ts'

const winkel = useGemeente()
const thema = useThema()
const MAX_REEKSEN = 8
const SOORTEN: { id: Soort | 'alle'; naam: string }[] = [
  { id: 'GR', naam: 'Gemeenteraad' }, { id: 'TK', naam: 'Tweede Kamer' },
  { id: 'PS', naam: 'Provinciale Staten' }, { id: 'EP', naam: 'Europees Parlement' }, { id: 'alle', naam: 'Alle verkiezingen' },
]
const soort = ref<Soort | 'alle'>('GR')
const buurt = ref<string>('')
const gekozen = ref<string[]>([])

const verkiezingen = computed(() => winkel.verkiezingen.filter((v) => soort.value === 'alle' || v.soort === soort.value))
const partijen = computed(() => (winkel.manifest ? partijenOpGrootte(winkel.manifest, winkel.uitslagen, verkiezingen.value) : []))
// De 24 grootste: kleinere lijsten zijn op deze schaal niet van de nullijn te onderscheiden.
const keuzes = computed(() => partijen.value.slice(0, 24))

watch([soort, () => winkel.slug], () => { gekozen.value = partijen.value.slice(0, 6).map((p) => p.id) }, { immediate: true })

/** Buurten waar in minstens één van deze verkiezingen een gewoon stembureau stond. */
const buurten = computed(() => {
  const m = winkel.manifest
  if (!m) return []
  const met = new Set<string>()
  for (const v of verkiezingen.value) for (const [code, c] of buurtcijfers(m, winkel.uitslagen[v.id])) if (!c.viaBuurt) met.add(code)
  return m.buurten.filter((b) => met.has(b.code))
})
watch(buurten, (lijst) => { if (buurt.value && !lijst.some((b) => b.code === buurt.value)) buurt.value = '' })

function wissel(id: string) {
  if (gekozen.value.includes(id)) gekozen.value = gekozen.value.filter((g) => g !== id)
  else if (gekozen.value.length < MAX_REEKSEN) gekozen.value = [...gekozen.value, id]
}

const labels = computed(() => verkiezingen.value.map((v) => (soort.value === 'alle' ? `${v.soort} ${v.datum.slice(0, 4)}` : v.datum.slice(0, 4))))
const rijen = computed(() => {
  const m = winkel.manifest
  if (!m) return []
  // De volgorde volgt de partij, niet de keuze: een partij houdt haar plek en kleur als er een reeks wegvalt.
  return partijen.value.filter((p) => gekozen.value.includes(p.id)).map((p) => ({
    partij: p,
    punten: reeks(m, winkel.uitslagen, p, verkiezingen.value, buurt.value || undefined),
  }))
})
const reeksen = computed<Reeks[]>(() => rijen.value.map((r) => ({
  sleutel: r.partij.id, naam: r.partij.kort, kleur: r.partij.kleur,
  waarden: r.punten.map((p) => (p.aandeel === null ? null : Math.round(p.aandeel * 1000) / 10)),
})))
const heeftSter = computed(() => rijen.value.some((r) => r.punten.some((p) => p.via)))

const opkomstReeks = computed<Reeks[]>(() => {
  void thema.versie
  return [{ sleutel: 'opkomst', naam: 'Opkomst', kleur: token('--serie-1'), waarden: verkiezingen.value.map((v) => { const o = opkomst(winkel.uitslagen[v.id]); return o === null ? null : Math.round(o * 1000) / 10 }) }]
})
const gebiedsnaam = computed(() => (buurt.value ? winkel.buurtnaam.get(buurt.value) ?? '' : winkel.manifest?.naam ?? ''))
</script>

<template>
  <template v-if="winkel.manifest">
    <h1 class="section-title">Door de jaren in {{ winkel.manifest.naam }}</h1>
    <p class="section-sub">
      Hoe partijen het deden van verkiezing tot verkiezing. Vergelijk bij voorkeur binnen één soort verkiezing:
      bij de Tweede Kamer stemmen meer mensen, en op andere partijen, dan bij de gemeenteraad.
    </p>

    <div class="filterrij geen-druk">
      <div class="veld">
        <span id="soortlabel">Soort verkiezing</span>
        <div class="pillen" role="group" aria-labelledby="soortlabel">
          <button v-for="s in SOORTEN" :key="s.id" type="button" class="pil" :aria-pressed="soort === s.id" @click="soort = s.id">{{ s.naam }}</button>
        </div>
      </div>
      <div class="veld">
        <label for="gebied">Gebied</label>
        <select id="gebied" v-model="buurt">
          <option value="">Hele gemeente</option>
          <option v-for="b in buurten" :key="b.code" :value="b.code">{{ b.naam }}</option>
        </select>
      </div>
    </div>

    <section class="card" style="margin-top: 16px">
      <h2>Aandeel van de geldige stemmen — {{ gebiedsnaam }}</h2>
      <p class="toelichting">
        Kies tot {{ MAX_REEKSEN }} partijen. Een onderbroken lijn betekent dat de partij die keer niet meedeed<span v-if="buurt">, of dat er in de buurt toen geen stembureau stond</span>.
      </p>
      <div class="pillen geen-druk" style="margin-top: 10px" role="group" aria-label="Partijen in de grafiek">
        <button
          v-for="p in keuzes" :key="p.id" type="button" class="pil" :aria-pressed="gekozen.includes(p.id)"
          :disabled="!gekozen.includes(p.id) && gekozen.length >= MAX_REEKSEN" @click="wissel(p.id)"
        >
          <span class="stip" :style="{ background: p.kleur }"></span>{{ p.kort }}
        </button>
      </div>
      <Lijngrafiek v-if="reeksen.length" :labels="labels" :reeksen="reeksen" :beschrijving="`Lijngrafiek van het stemaandeel per partij in ${gebiedsnaam}; de cijfers staan in de tabel eronder`" />
      <p v-else class="gedempt" style="margin-top: 12px">Kies een of meer partijen.</p>
      <div class="tabel-wrap">
        <table class="tabel">
          <thead><tr><th>Partij</th><th v-for="(l, i) in labels" :key="i" class="getal">{{ l }}</th></tr></thead>
          <tbody>
            <tr v-for="r in rijen" :key="r.partij.id">
              <td><span class="naamcel"><span class="stip" :style="{ background: r.partij.kleur }"></span>{{ r.partij.naam }}</span></td>
              <td v-for="(p, i) in r.punten" :key="i" class="getal">
                {{ procent(p.aandeel) }}<span v-if="p.via" class="gedempt" :title="p.via === 'onderdelen' ? 'Optelsom van de partijen die toen apart meededen' : 'Uitslag van de gezamenlijke lijst waarop de partij meedeed'"> *</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="heeftSter" class="toelichting">
        * De partij deed die keer onder een andere vlag mee. Bij een gezamenlijke lijst staat de uitslag van die hele lijst; bij partijen die later samengingen de optelsom van de aparte lijsten.
      </p>
    </section>

    <section v-if="!buurt" class="card" style="margin-top: 16px">
      <h2>Opkomst</h2>
      <p class="toelichting">Getelde stembiljetten als aandeel van de kiesgerechtigden. Bestaat alleen voor de gemeente als geheel.</p>
      <Lijngrafiek :labels="labels" :reeksen="opkomstReeks" :vanaf-nul="true" :beschrijving="`Lijngrafiek van de opkomst in ${winkel.manifest.naam}`" />
      <div class="tabel-wrap">
        <table class="tabel">
          <thead><tr><th></th><th v-for="(l, i) in labels" :key="i" class="getal">{{ l }}</th></tr></thead>
          <tbody><tr><td>Opkomst</td><td v-for="v in verkiezingen" :key="v.id" class="getal">{{ procent(opkomst(winkel.uitslagen[v.id])) }}</td></tr></tbody>
        </table>
      </div>
    </section>

    <BronVermelding :bronnen="['kiesraad']" />
  </template>
</template>
