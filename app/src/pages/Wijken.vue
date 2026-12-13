<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import BronVermelding from '../components/BronVermelding.vue'
import Spreiding, { type Spreidpunt } from '../components/Spreiding.vue'
import Staven, { type Staaf } from '../components/Staven.vue'
import VerkiezingKiezer from '../components/VerkiezingKiezer.vue'
import { laadWijkprofiel } from '../lib/data.ts'
import { metEenheid, procent } from '../lib/opmaak.ts'
import type { Wijkprofiel } from '../lib/soorten.ts'
import { aandeelVanPartij, buurtcijfers } from '../lib/uitslag.ts'
import { useGemeente } from '../stores/gemeente.ts'
import { token, useThema } from '../stores/thema.ts'

const winkel = useGemeente()
const thema = useThema()
const profiel = shallowRef<Wijkprofiel | null>(null)
const fout = ref(false)
const indicatorId = ref('inwoners')
const partijId = ref<string | null>(null)
const gekozen = ref<string | null>(null)

async function laad() {
  if (!winkel.slug) return
  fout.value = false
  try { profiel.value = await laadWijkprofiel(winkel.slug) } catch { profiel.value = null; fout.value = true }
}
onMounted(laad)
watch(() => winkel.slug, () => { gekozen.value = null; laad() })

const indicator = computed(() => profiel.value?.indicatoren.find((i) => i.id === indicatorId.value) ?? profiel.value?.indicatoren[0] ?? null)
const groepen = computed(() => (profiel.value?.groepen ?? []).map((g) => ({ ...g, indicatoren: profiel.value!.indicatoren.filter((i) => i.groep === g.id) })))
const gemeentewaarde = computed(() => (profiel.value && indicator.value && winkel.manifest ? profiel.value.gebieden[winkel.manifest.code]?.[indicator.value.id] ?? null : null))
const waarde = (code: string) => (profiel.value && indicator.value ? profiel.value.gebieden[code]?.[indicator.value.id] ?? null : null)
// Een aantal (inwoners, woningen) is per buurt niet met de gemeente te vergelijken; een aandeel of gemiddelde wel.
const vergelijkbaar = computed(() => indicator.value?.eenheid !== 'aantal')

const staven = computed<Staaf[]>(() => {
  void thema.versie
  const ind = indicator.value
  if (!ind || !winkel.manifest) return []
  return winkel.manifest.buurten
    .map((b) => ({ buurt: b, w: waarde(b.code) }))
    .filter((r): r is { buurt: typeof r.buurt; w: number } => r.w !== null)
    .sort((a, b) => b.w - a.w)
    .map(({ buurt, w }) => ({
      sleutel: buurt.code, naam: buurt.naam, waarde: w, kleur: token('--serie-1'), tekst: metEenheid(w, ind.eenheid),
      merk: vergelijkbaar.value && gemeentewaarde.value !== null ? gemeentewaarde.value : undefined,
    }))
})
const zonderCijfer = computed(() => (winkel.manifest?.buurten ?? []).filter((b) => waarde(b.code) === null).map((b) => b.naam))

// --- Naast de uitslag ---
const partijen = computed(() => {
  const u = winkel.uitslag
  if (!u) return []
  return [...u.lijsten].sort((a, b) => b.stemmen - a.stemmen).map((l) => winkel.partijen.get(l.partij)!).filter(Boolean)
})
watch(partijen, (lijst) => { if (!lijst.some((p) => p.id === partijId.value)) partijId.value = lijst[0]?.id ?? null }, { immediate: true })
const partij = computed(() => (partijId.value ? winkel.partijen.get(partijId.value) ?? null : null))

const punten = computed<Spreidpunt[]>(() => {
  const u = winkel.uitslag
  const m = winkel.manifest
  if (!u || !m || !partij.value || !winkel.verkiezingId || !indicator.value) return []
  const uit: Spreidpunt[] = []
  for (const [code, cijfer] of buurtcijfers(m, u)) {
    // Alleen buurten met een eigen stembureau: een geleende uitslag zou hetzelfde punt twee keer tekenen.
    if (cijfer.viaBuurt) continue
    const x = waarde(code)
    const aandeel = aandeelVanPartij(partij.value, winkel.verkiezingId, u, cijfer.stemmen, cijfer.geldig)
    if (x === null || aandeel === null) continue
    uit.push({ sleutel: code, naam: winkel.buurtnaam.get(code) ?? code, x, y: Math.round(aandeel * 1000) / 10 })
  }
  return uit.sort((a, b) => a.x - b.x)
})

const profielregels = computed(() => {
  if (!profiel.value || !winkel.manifest) return []
  const buurt = gekozen.value ? profiel.value.gebieden[gekozen.value] ?? {} : null
  const gemeente = profiel.value.gebieden[winkel.manifest.code] ?? {}
  return groepen.value.map((g) => ({
    naam: g.naam,
    regels: g.indicatoren.map((i) => ({ ...i, buurt: buurt ? buurt[i.id] ?? null : null, gemeente: gemeente[i.id] ?? null })),
  }))
})
const gekozenNaam = computed(() => (gekozen.value ? winkel.buurtnaam.get(gekozen.value) ?? gekozen.value : null))
// De eenheid hoort erbij waar het getal haar niet zelf draagt en de naam haar niet al noemt.
const eenheidTekst = (eenheid: string, naam = '') => (['%', 'aantal', 'km', '× € 1.000'].includes(eenheid) || naam.toLowerCase().includes(eenheid.toLowerCase()) ? '' : ` (${eenheid})`)
</script>

<template>
  <template v-if="winkel.manifest">
    <h1 class="section-title">Wijkprofiel van {{ winkel.manifest.naam }}</h1>
    <p class="section-sub">
      Wie er woont en hoe, per buurt, volgens het CBS. Bedoeld om de uitslag in een buurt te kunnen plaatsen, niet om
      stemgedrag te verklaren.
    </p>

    <p v-if="fout" class="melding" role="alert">Het wijkprofiel van deze gemeente kon niet worden geladen.</p>
    <template v-else-if="profiel && indicator">
      <div class="filterrij geen-druk">
        <div class="veld">
          <label for="indicator">Kenmerk</label>
          <select id="indicator" v-model="indicatorId">
            <optgroup v-for="g in groepen" :key="g.id" :label="g.naam">
              <option v-for="i in g.indicatoren" :key="i.id" :value="i.id">{{ i.naam }}</option>
            </optgroup>
          </select>
        </div>
      </div>

      <div class="rooster twee">
        <section class="card">
          <h2>{{ indicator.naam }}{{ eenheidTekst(indicator.eenheid, indicator.naam) }} per buurt</h2>
          <p class="toelichting">
            Cijfers over {{ indicator.jaar }}.<span v-if="indicator.toelichting"> {{ indicator.toelichting }}</span>
            <span v-if="vergelijkbaar && gemeentewaarde !== null"> Het streepje is de gemeente als geheel: {{ metEenheid(gemeentewaarde, indicator.eenheid) }}.</span>
            Klik op een buurt voor het hele profiel.
          </p>
          <Staven :staven="staven" kiesbaar :gekozen="gekozen" merk-uitleg="Het streepje is de gemeente als geheel" @kies="gekozen = $event" />
          <p v-if="zonderCijfer.length" class="toelichting" style="margin-top: 8px">
            Geen cijfer voor {{ zonderCijfer.join(', ') }}: het CBS publiceert niets waar te weinig mensen wonen.
          </p>
        </section>

        <section class="card">
          <h2>{{ gekozenNaam ?? winkel.manifest.naam }}</h2>
          <p class="toelichting">{{ gekozenNaam ? 'De buurt naast de gemeente als geheel.' : 'De gemeente als geheel. Klik links op een buurt om te vergelijken.' }}</p>
          <div class="tabel-wrap">
            <table class="tabel">
              <thead><tr><th>Kenmerk</th><th v-if="gekozenNaam" class="getal">Buurt</th><th class="getal">Gemeente</th><th class="getal">Jaar</th></tr></thead>
              <tbody v-for="g in profielregels" :key="g.naam">
                <tr class="groep"><th :colspan="gekozenNaam ? 4 : 3" scope="colgroup">{{ g.naam }}</th></tr>
                <tr v-for="r in g.regels" :key="r.id">
                  <td>{{ r.naam }}{{ eenheidTekst(r.eenheid, r.naam) }}</td>
                  <td v-if="gekozenNaam" class="getal">{{ metEenheid(r.buurt, r.eenheid) }}</td>
                  <td class="getal">{{ metEenheid(r.gemeente, r.eenheid) }}</td>
                  <td class="getal gedempt">{{ r.jaar }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section v-if="winkel.uitslag && winkel.verkiezing" class="card" style="margin-top: 16px">
        <h2>Naast de uitslag</h2>
        <p class="toelichting">
          Elke stip is een buurt met een eigen stembureau: het kenmerk hierboven tegen het aandeel van een partij.
          Lees dit voorzichtig. Het zijn weinig buurten, een stembureau trekt ook kiezers van buiten de buurt, en een
          samenhang tussen buurten zegt niets over hoe een bewoner stemt.
        </p>
        <div class="filterrij geen-druk" style="margin-top: 12px">
          <VerkiezingKiezer />
          <div class="veld">
            <label for="wijkpartij">Partij</label>
            <select id="wijkpartij" v-model="partijId">
              <option v-for="p in partijen" :key="p.id" :value="p.id">{{ p.naam }}</option>
            </select>
          </div>
        </div>
        <template v-if="punten.length && partij">
          <Spreiding
            v-if="punten.length >= 4"
            :punten="punten" :x-titel="`${indicator.naam}${eenheidTekst(indicator.eenheid, indicator.naam) || (indicator.eenheid === '%' ? ' (%)' : '')}`" :y-titel="`Aandeel ${partij.kort} (%)`"
            :beschrijving="`Spreidingsgrafiek van ${indicator.naam} tegen het aandeel van ${partij.naam} per buurt; de cijfers staan in de tabel eronder`"
          />
          <p v-else class="gedempt" style="margin-top: 12px">Te weinig buurten ({{ punten.length }}) voor een grafiek; de cijfers staan hieronder.</p>
          <div class="tabel-wrap">
            <table class="tabel">
              <thead><tr><th>Buurt</th><th class="getal">{{ indicator.naam }}</th><th class="getal">Aandeel {{ partij.kort }}</th></tr></thead>
              <tbody>
                <tr v-for="p in punten" :key="p.sleutel">
                  <td>{{ p.naam }}</td><td class="getal">{{ metEenheid(p.x, indicator.eenheid) }}</td><td class="getal">{{ procent(p.y / 100) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
        <p v-else class="gedempt" style="margin-top: 12px">Geen buurt met een eigen stembureau en een cijfer voor dit kenmerk.</p>
      </section>

      <BronVermelding :bronnen="['cbs-kerncijfers', 'cbs-kaart', 'kiesraad']" />
    </template>
  </template>
</template>

<style scoped>
.groep th { text-align: left; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); padding-top: 14px; }
</style>
