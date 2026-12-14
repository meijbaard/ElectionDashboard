<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BronVermelding from '../components/BronVermelding.vue'
import Lijngrafiek, { type Reeks } from '../components/Lijngrafiek.vue'
import { getal, procent, verschil } from '../lib/opmaak.ts'
import type { Soort } from '../lib/soorten.ts'
import { buurtcijfers, opkomst, opkomstPerBuurt, partijenOpGrootte, raadEnKamer, reeks, stemmenInBuurt, type Buurtopkomst } from '../lib/uitslag.ts'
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

// --- Uitgebrachte stemmen in één buurt ---
// Geen opkomst: die bestaat per buurt niet. Wel de geldige stemmen in de eigen
// gewone stembureaus, met het aantal stembureaus erbij, omdat een stembureau
// meer of minder het getal net zo goed verandert als een andere opkomst.
const buurtstemmen = computed(() => (winkel.manifest && buurt.value ? stemmenInBuurt(winkel.manifest, winkel.uitslagen, verkiezingen.value, buurt.value) : []))
const buurtstemmenReeks = computed<Reeks[]>(() => {
  void thema.versie
  return [{ sleutel: 'geldig', naam: 'Geldige stemmen', kleur: token('--serie-1'), waarden: buurtstemmen.value.map((p) => p.geldig) }]
})
const wisseltStembureaus = computed(() => new Set(buurtstemmen.value.map((p) => p.stembureaus).filter((n) => n !== null)).size > 1)

// --- Raad tegenover Kamer per buurt ---
// Altijd de laatste raadsverkiezing tegen de Kamerverkiezing daarvóór, los van de
// soortkeuze hierboven: bij de Kamer komen er meer mensen, dus het verschil laat
// zien hoeveel kiezers een buurt bij de raad liet thuisblijven.
const paar = computed(() => raadEnKamer(winkel.verkiezingen))
const vergelijking = computed(() => {
  const m = winkel.manifest
  const p = paar.value
  if (!m || !p || !winkel.uitslagen[p.raad.id] || !winkel.uitslagen[p.kamer.id]) return null
  const uit = opkomstPerBuurt(m, winkel.uitslagen[p.raad.id], winkel.uitslagen[p.kamer.id])
  return uit.buurten.length ? uit : null
})
function waaromNiet(b: Buurtopkomst): string {
  if (b.kamer === null) return `geen eigen stembureau bij ${paar.value?.kamer.naam ?? 'de Kamer'}`
  if (b.kamer === 0 || b.raad === 0) return 'geen geldige stemmen bij een van beide verkiezingen'
  return `ander aantal stembureaus: ${b.stembureaus.raad} bij de raad, ${b.stembureaus.kamer} bij de Kamer`
}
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

    <section v-if="buurt" class="card" style="margin-top: 16px">
      <h2>Uitgebrachte stemmen in {{ gebiedsnaam }}</h2>
      <p class="toelichting">
        Geldige stemmen in de gewone stembureaus van de buurt. Een opkomst per buurt bestaat niet: het aantal kiesgerechtigden per stembureau is niet bruikbaar,
        en je mag overal in de gemeente stemmen. Een onderbroken lijn betekent dat er toen geen stembureau in de buurt stond.
      </p>
      <Lijngrafiek :labels="labels" :reeksen="buurtstemmenReeks" eenheid="" :vanaf-nul="true" :beschrijving="`Lijngrafiek van de geldige stemmen in de stembureaus van ${gebiedsnaam}; de cijfers staan in de tabel eronder`" />
      <div class="tabel-wrap">
        <table class="tabel">
          <thead><tr><th></th><th v-for="(l, i) in labels" :key="i" class="getal">{{ l }}</th></tr></thead>
          <tbody>
            <tr><td>Geldige stemmen</td><td v-for="p in buurtstemmen" :key="p.verkiezing.id" class="getal">{{ getal(p.geldig) }}</td></tr>
            <tr><td>Gewone stembureaus</td><td v-for="p in buurtstemmen" :key="p.verkiezing.id" class="getal gedempt">{{ getal(p.stembureaus) }}</td></tr>
          </tbody>
        </table>
      </div>
      <p class="toelichting">
        Het aantal stembureaus in een buurt kan per verkiezing wisselen<template v-if="wisseltStembureaus">, en deed dat hier ook</template>.
        Komt er een bij of gaat er een weg, dan stemt er een ander deel van de omgeving en zegt een verschil in stemmen weinig over de buurt zelf.
      </p>
    </section>

    <section v-if="!buurt && paar && vergelijking" class="card" style="margin-top: 16px">
      <h2>Raad tegenover Kamer per buurt</h2>
      <p class="toelichting">
        Geldige stemmen in de gewone stembureaus van elke buurt bij {{ paar.raad.naam }}, als deel van die bij {{ paar.kamer.naam }}, de laatste Kamerverkiezing daarvóór.
        Deze vergelijking is altijd raad tegen Kamer, welke soort verkiezing hierboven ook gekozen is.
        Bovenaan de buurten waar de raad naar verhouding het minst trok: daar bleven de meeste Kamerkiezers thuis.
      </p>
      <div class="tabel-wrap">
        <table class="tabel">
          <thead>
            <tr>
              <th>Buurt</th><th class="getal">Stemmen raad</th><th class="getal">Stemmen Kamer</th>
              <th class="getal">Raad als % van Kamer</th><th class="getal">T.o.v. gemeente</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="b in vergelijking.buurten" :key="b.buurt" :class="{ gedempt: !b.vergelijkbaar }">
              <td>{{ winkel.buurtnaam.get(b.buurt) ?? b.buurt }}<div v-if="!b.vergelijkbaar" class="klein">niet te vergelijken: {{ waaromNiet(b) }}</div></td>
              <td class="getal">{{ getal(b.raad) }}</td>
              <td class="getal">{{ getal(b.kamer) }}</td>
              <td class="getal">{{ procent(b.verhouding) }}</td>
              <td class="getal">{{ b.vergelijkbaar && vergelijking.gemiddelde !== null ? verschil((b.verhouding! - vergelijking.gemiddelde) * 100) : '–' }}</td>
            </tr>
          </tbody>
          <tfoot v-if="vergelijking.gemiddelde !== null">
            <tr><td>Gemeente (vergelijkbare buurten)</td><td></td><td></td><td class="getal">{{ procent(vergelijking.gemiddelde) }}</td><td></td></tr>
          </tfoot>
        </table>
      </div>
      <p class="toelichting">
        'T.o.v. gemeente' is het verschil in procentpunt met het gemiddelde van de gemeente, berekend over de buurten die bij beide verkiezingen evenveel eigen stembureaus hadden.
        {{ vergelijking.buurten.some((b) => !b.vergelijkbaar) ? 'De andere buurten staan onderaan, gedempt.' : 'Hier geldt dat voor alle buurten.' }}
        Die eis is er omdat er bij een stembureau meer of minder een ander deel van de omgeving stemt, en je dan andere kiezers vergelijkt.
        Stations en bijzondere stembureaus tellen niet mee, omdat hun kiezers uit de hele gemeente komen.
      </p>
    </section>

    <BronVermelding :bronnen="['kiesraad']" />
  </template>
</template>

<style scoped>
.klein { font-size: 12px; }
tfoot td { border-top: 2px solid var(--border-sterk); font-weight: 600; }
</style>
