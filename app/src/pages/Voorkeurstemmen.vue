<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BronVermelding from '../components/BronVermelding.vue'
import PartijKop from '../components/PartijKop.vue'
import Staven, { type Staaf } from '../components/Staven.vue'
import { laadKandidaten } from '../lib/data.ts'
import { decimaal, getal, procent, verschil } from '../lib/opmaak.ts'
import { usePartijdata } from '../lib/partijdata.ts'
import { useGemeente } from '../stores/gemeente.ts'
import { token, useThema } from '../stores/thema.ts'

const props = defineProps<{ gemeente: string; partij: string }>()
const winkel = useGemeente()
const thema = useThema()
const { gegevens, fout, bezig } = usePartijdata(() => props.partij, laadKandidaten)

const verkiezingId = ref<string | null>(null)
const lijstNr = ref<number | null>(null)
const kandidaatNr = ref<number | null>(null)

const verkiezingen = computed(() => winkel.verkiezingen.filter((v) => gegevens.value?.verkiezingen[v.id]))
watch(verkiezingen, (lijst) => { verkiezingId.value = lijst[lijst.length - 1]?.id ?? null }, { immediate: true })
const blok = computed(() => (verkiezingId.value ? gegevens.value?.verkiezingen[verkiezingId.value] ?? null : null))
watch(blok, (b) => { lijstNr.value = b?.lijsten[0]?.nr ?? null }, { immediate: true })
const lijst = computed(() => blok.value?.lijsten.find((l) => l.nr === lijstNr.value) ?? null)
watch(lijst, (l) => { kandidaatNr.value = l?.kandidaten[0]?.nr ?? null }, { immediate: true })
const kandidaat = computed(() => lijst.value?.kandidaten.find((k) => k.nr === kandidaatNr.value) ?? null)
const uitslag = computed(() => (verkiezingId.value ? winkel.uitslagen[verkiezingId.value] ?? null : null))
const partijkleur = computed(() => winkel.partijen.get(props.partij)?.kleur ?? token('--serie-1'))

const status = (k: { gekozen: boolean; met_voorkeur: boolean; drempel_gehaald: boolean }, plek: number, zetels: number) => {
  // Wie lager stond dan de lijst zetels kreeg, is alleen door voorkeurstemmen in de raad gekomen.
  if (k.gekozen && plek > zetels) return 'gekozen, de lijstvolgorde doorbroken'
  if (k.gekozen && k.met_voorkeur) return 'gekozen met voorkeurstemmen'
  if (k.gekozen) return 'gekozen op lijstvolgorde'
  if (k.drempel_gehaald) return 'voorkeurdrempel gehaald'
  return ''
}

const staven = computed<Staaf[]>(() => {
  void thema.versie
  const l = lijst.value
  if (!l) return []
  const zetels = l.zetels ?? 0
  return l.kandidaten.map((k, i) => ({
    sleutel: String(k.nr), naam: `${k.nr}. ${k.naam}`,
    sub: [k.woonplaats, blok.value?.heeft_gekozenen ? status(k, i + 1, zetels) : (k.drempel_gehaald ? 'voorkeurdrempel gehaald' : '')].filter(Boolean).join(' · '),
    waarde: k.stemmen, kleur: partijkleur.value, tekst: getal(k.stemmen),
    extra: procent(l.stemmen ? k.stemmen / l.stemmen : 0),
  }))
})

// De kandidaat per buurt, naast de lijst als geheel. Alleen gewone stembureaus
// tellen mee in een buurt; het stembureau-overzicht eronder toont ze allemaal.
const perBuurt = computed(() => {
  const k = kandidaat.value
  const l = lijst.value
  const u = uitslag.value
  if (!k || !l || !u || !winkel.manifest) return []
  const kolom = u.lijsten.findIndex((x) => x.nr === l.nr)
  const teltMee = new Set(winkel.manifest.telt_mee_in_buurt)
  const som = new Map<string, { eigen: number; lijst: number }>()
  u.stembureaus.forEach((bureau, i) => {
    if (!bureau.buurt || !teltMee.has(bureau.soort)) return
    const rij = som.get(bureau.buurt) ?? { eigen: 0, lijst: 0 }
    rij.eigen += k.per_bureau[i] ?? 0
    rij.lijst += bureau.stemmen[kolom] ?? 0
    som.set(bureau.buurt, rij)
  })
  const gemiddeld = l.stemmen ? k.stemmen / l.stemmen : 0
  return [...som].map(([code, rij]) => {
    const aandeel = rij.lijst ? rij.eigen / rij.lijst : null
    return {
      code, naam: winkel.buurtnaam.get(code) ?? code, ...rij, aandeel,
      verwacht: rij.lijst * gemiddeld,
      punten: aandeel === null ? null : (aandeel - gemiddeld) * 100,
    }
  }).sort((a, b) => (b.punten ?? -Infinity) - (a.punten ?? -Infinity))
})
const gemiddeld = computed(() => (kandidaat.value && lijst.value?.stemmen ? kandidaat.value.stemmen / lijst.value.stemmen : 0))
const buurtstaven = computed<Staaf[]>(() => {
  void thema.versie
  return perBuurt.value.filter((r) => r.aandeel !== null).map((r) => ({
    sleutel: r.code, naam: r.naam, sub: `${getal(r.eigen)} van ${getal(r.lijst)} lijststemmen`,
    waarde: r.aandeel!, merk: gemiddeld.value, kleur: partijkleur.value, tekst: procent(r.aandeel),
    extra: verschil(r.punten), extraKlasse: (r.punten ?? 0) > 0.05 ? 'plus' : (r.punten ?? 0) < -0.05 ? 'min' : '',
  }))
})
const perBureau = computed(() => {
  const k = kandidaat.value
  const l = lijst.value
  const u = uitslag.value
  if (!k || !l || !u) return []
  const kolom = u.lijsten.findIndex((x) => x.nr === l.nr)
  return u.stembureaus.map((bureau, i) => ({
    id: bureau.id, naam: bureau.naam, soort: bureau.soort, buurt: bureau.buurt ? winkel.buurtnaam.get(bureau.buurt) ?? '–' : '–',
    eigen: k.per_bureau[i] ?? 0, lijst: bureau.stemmen[kolom] ?? 0,
    aandeel: bureau.stemmen[kolom] ? (k.per_bureau[i] ?? 0) / bureau.stemmen[kolom] : null,
  }))
})
const viaTekst = computed(() => (lijst.value?.via === 'onderdelen' ? 'Dit is de lijst van een partij die later in deze partij is opgegaan.'
  : lijst.value?.via === 'gezamenlijk' ? 'Dit is een gezamenlijke lijst waarop de partij meedeed.' : ''))
</script>

<template>
  <PartijKop titel="Voorkeurstemmen" :partij="partij" :fout="fout" :bezig="bezig">
    Wat elke kandidaat op de lijst haalde, en in welke buurten een kandidaat het beter doet dan je op grond van de lijst zou verwachten.
    <template #filters>
      <div v-if="verkiezingen.length" class="veld">
        <span id="vklabel">Raadsverkiezing</span>
        <div class="pillen" role="group" aria-labelledby="vklabel">
          <button v-for="v in verkiezingen" :key="v.id" type="button" class="pil" :aria-pressed="verkiezingId === v.id" @click="verkiezingId = v.id">{{ v.datum.slice(0, 4) }}</button>
        </div>
      </div>
      <div v-if="blok && blok.lijsten.length > 1" class="veld">
        <label for="lijstkiezer">Lijst</label>
        <select id="lijstkiezer" v-model.number="lijstNr">
          <option v-for="l in blok.lijsten" :key="l.nr" :value="l.nr">{{ l.naam }}</option>
        </select>
      </div>
    </template>
  </PartijKop>

  <template v-if="gegevens && blok && lijst">
    <p v-if="viaTekst" class="melding info" role="note">{{ viaTekst }}</p>
    <p v-if="!blok.heeft_namen" class="melding info" role="note">Bij deze verkiezing heeft de Kiesraad geen kandidatenlijst met namen gepubliceerd; de kandidaten staan op nummer.</p>

    <div class="rooster twee">
      <section class="card">
        <h2>{{ lijst.naam }}</h2>
        <p class="toelichting">
          {{ getal(lijst.stemmen) }} stemmen<span v-if="lijst.zetels !== null && lijst.zetels !== undefined">, {{ lijst.zetels }} {{ lijst.zetels === 1 ? 'zetel' : 'zetels' }}</span>.
          <span v-if="blok.voorkeurdrempel.stemmen">
            Wie {{ decimaal(blok.voorkeurdrempel.stemmen) }} stemmen of meer haalt ({{ blok.voorkeurdrempel.procent }}% van de kiesdeler) is met voorkeur gekozen,
            zolang de lijst zetels heeft.
          </span>
          Het percentage is het aandeel binnen de lijst. Klik op een kandidaat voor de buurten.
        </p>
        <Staven :staven="staven" kiesbaar :gekozen="String(kandidaatNr)" @kies="kandidaatNr = Number($event)" />
      </section>

      <section v-if="kandidaat" class="card">
        <h2>{{ kandidaat.naam }}</h2>
        <p class="toelichting">
          {{ getal(kandidaat.stemmen) }} stemmen, {{ procent(gemiddeld) }} van de lijst. Per buurt: het aandeel van de lijststemmen dat naar deze kandidaat ging.
          Het streepje is het gemiddelde over de gemeente; de laatste kolom het verschil in procentpunten.
        </p>
        <Staven :staven="buurtstaven" :max="Math.max(gemiddeld, ...buurtstaven.map((s) => s.waarde))" merk-uitleg="Het streepje is het aandeel van de kandidaat binnen de lijst in de hele gemeente" />
        <p class="toelichting" style="margin-top: 8px">
          Bij weinig lijststemmen in een buurt zegt een afwijking weinig: een paar stemmen maken dan al procenten verschil.
        </p>
      </section>
    </div>

    <section v-if="kandidaat" class="card" style="margin-top: 16px">
      <h2>{{ kandidaat.naam }} per stembureau</h2>
      <div class="tabel-wrap">
        <table class="tabel">
          <thead><tr><th>Stembureau</th><th>Buurt</th><th class="getal">Stemmen kandidaat</th><th class="getal">Stemmen lijst</th><th class="getal">Aandeel binnen de lijst</th></tr></thead>
          <tbody>
            <tr v-for="r in perBureau" :key="r.id">
              <td>{{ r.naam }} <span v-if="!winkel.manifest?.telt_mee_in_buurt.includes(r.soort)" class="badge">{{ r.soort }}</span></td>
              <td>{{ r.buurt }}</td>
              <td class="getal">{{ getal(r.eigen) }}</td>
              <td class="getal">{{ getal(r.lijst) }}</td>
              <td class="getal">{{ procent(r.aandeel) }}</td>
            </tr>
          </tbody>
          <tfoot><tr><td>Totaal</td><td></td><td class="getal">{{ getal(kandidaat.stemmen) }}</td><td class="getal">{{ getal(lijst.stemmen) }}</td><td class="getal">{{ procent(gemiddeld) }}</td></tr></tfoot>
        </table>
      </div>
    </section>

    <BronVermelding :bronnen="['kiesraad']" extra="Kandidaten en stemmen per kandidaat: Kiesraad (EML)." />
  </template>
</template>

<style scoped>
tfoot td { border-top: 2px solid var(--border-sterk); font-weight: 600; }
</style>
