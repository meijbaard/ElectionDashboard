<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import BronVermelding from '../components/BronVermelding.vue'
import Staven, { type Staaf } from '../components/Staven.vue'
import { DataFout, laadKandidaten } from '../lib/data.ts'
import { decimaal, getal, procent, verschil } from '../lib/opmaak.ts'
import type { Kandidaten } from '../lib/soorten.ts'
import { kandidaatPerBureau, kandidaatPerBuurt, kiesLijst, kiesVerkiezing, metKandidaten, partijVoorAdres, status } from '../lib/voorkeur.ts'
import { useGemeente } from '../stores/gemeente.ts'
import { token, useThema } from '../stores/thema.ts'

// Stemmen per kandidaat zijn officiële cijfers van de Kiesraad en dus openbaar:
// deze pagina vraagt geen account en leest alleen uit /data.
const winkel = useGemeente()
const thema = useThema()
const route = useRoute()
const router = useRouter()

// --- welke verkiezing ---
// De pagina volgt de verkiezing uit het adres (?v=) zolang daar kandidaten van
// zijn, en laat die keuze verder met rust: wie van een Kamerverkiezing komt,
// ziet hier de laatste raadsverkiezing en vindt op de andere pagina's zijn
// Kamerverkiezing terug.
const keuzes = computed(() => metKandidaten(winkel.verkiezingen))
const regel = computed(() => kiesVerkiezing(winkel.verkiezingen, winkel.verkiezingId))
const uitslag = computed(() => (regel.value ? winkel.uitslagen[regel.value.id] ?? null : null))

// --- laden ---
const gegevens = shallowRef<Kandidaten | null>(null)
const fout = ref<'ontbreekt' | 'storing' | null>(null)
const bezig = ref(false)
const poging = ref(0)
// De gemeente komt uit het manifest en niet uit het adres: tijdens het wisselen
// van gemeente staat het oude manifest er nog, met zijn eigen verkiezingen.
watch([() => winkel.manifest?.slug ?? null, () => regel.value?.id ?? null, poging], async ([slug, id]) => {
  gegevens.value = null
  fout.value = null
  bezig.value = false
  if (!slug || !id) return
  // Intussen kan er al een andere gemeente of verkiezing gekozen zijn.
  const nogActueel = () => winkel.manifest?.slug === slug && regel.value?.id === id
  bezig.value = true
  try {
    const uitkomst = await laadKandidaten(slug, id)
    if (nogActueel()) gegevens.value = uitkomst
  } catch (e) {
    if (nogActueel()) fout.value = e instanceof DataFout && e.status === 404 ? 'ontbreekt' : 'storing'
  } finally {
    if (nogActueel()) bezig.value = false
  }
}, { immediate: true })

// --- welke lijst ---
// De partij staat in het adres, zodat een weergave te delen is en dezelfde
// partij gekozen blijft bij een andere verkiezing. Een lijst die niet met een
// partij aan te wijzen is, onthouden we alleen op de pagina.
const partijUitAdres = computed(() => (typeof route.query.partij === 'string' ? route.query.partij : null))
const losNr = ref<number | null>(null)
watch([() => regel.value?.id, partijUitAdres], () => { losNr.value = null })
const lijst = computed(() => (gegevens.value ? kiesLijst(gegevens.value.lijsten, partijUitAdres.value, losNr.value) : null))

async function kiesLijstNr(nr: number) {
  const lijsten = gegevens.value?.lijsten ?? []
  const gekozen = lijsten.find((l) => l.nr === nr)
  if (!gekozen) return
  const partij = partijVoorAdres(lijsten, gekozen)
  if (partij !== partijUitAdres.value) {
    const { partij: _oud, ...rest } = route.query
    await router.replace({ query: partij ? { ...rest, partij } : rest })
  }
  // Na het adres: een wijziging van de partij in het adres wist de keuze op nummer.
  losNr.value = partij ? null : nr
}

// --- welke kandidaat ---
const kandidaatNr = ref<number | null>(null)
watch(lijst, (l) => { kandidaatNr.value = l?.kandidaten[0]?.nr ?? null }, { immediate: true })
const kandidaat = computed(() => lijst.value?.kandidaten.find((k) => k.nr === kandidaatNr.value) ?? null)

const partij = computed(() => {
  const l = lijst.value
  if (!l) return null
  // Hoort de lijst bij geen partij, dan de kleur waarmee de uitslag haar toont.
  const id = l.partij ?? uitslag.value?.lijsten.find((x) => x.nr === l.nr)?.partij
  return id ? winkel.partijen.get(id) ?? null : null
})
const kleur = computed(() => {
  void thema.versie
  return partij.value?.kleur ?? token('--serie-1')
})

const rijen = computed(() => {
  const l = lijst.value
  if (!l || !gegevens.value) return []
  const zetels = l.zetels ?? 0
  return l.kandidaten.map((k, i) => ({
    ...k, aandeel: l.stemmen ? k.stemmen / l.stemmen : null,
    status: status(k, i + 1, zetels, gegevens.value!.heeft_gekozenen),
  }))
})
const staven = computed<Staaf[]>(() => rijen.value.map((k) => ({
  sleutel: String(k.nr), naam: `${k.nr}. ${k.naam}`,
  // De status eerst: in een smalle kolom valt het eind van de regel weg, en dan liever de woonplaats.
  sub: [k.status, k.woonplaats].filter(Boolean).join(' · '),
  waarde: k.stemmen, kleur: kleur.value, tekst: getal(k.stemmen), extra: procent(k.aandeel),
})))

const gemiddeld = computed(() => (kandidaat.value && lijst.value?.stemmen ? kandidaat.value.stemmen / lijst.value.stemmen : 0))
const perBuurt = computed(() => {
  if (!kandidaat.value || !lijst.value || !uitslag.value || !winkel.manifest) return []
  return kandidaatPerBuurt(kandidaat.value, lijst.value, uitslag.value, winkel.manifest.telt_mee_in_buurt)
})
const buurtstaven = computed<Staaf[]>(() => perBuurt.value.filter((r) => r.aandeel !== null).map((r) => ({
  sleutel: r.buurt, naam: winkel.buurtnaam.get(r.buurt) ?? r.buurt, sub: `${getal(r.eigen)} van ${getal(r.lijst)} lijststemmen`,
  waarde: r.aandeel!, merk: gemiddeld.value, kleur: kleur.value, tekst: procent(r.aandeel),
  extra: verschil(r.punten), extraKlasse: (r.punten ?? 0) > 0.05 ? 'plus' : (r.punten ?? 0) < -0.05 ? 'min' : '',
})))
const perBureau = computed(() => {
  if (!kandidaat.value || !lijst.value || !uitslag.value) return []
  const teltMee = new Set(winkel.manifest?.telt_mee_in_buurt ?? [])
  return kandidaatPerBureau(kandidaat.value, lijst.value, uitslag.value).map((r) => ({
    ...r, buurtnaam: r.buurt ? winkel.buurtnaam.get(r.buurt) ?? r.buurt : '–', bijzonder: !teltMee.has(r.soort),
  }))
})
</script>

<template>
  <template v-if="winkel.manifest">
    <h1 class="section-title">Voorkeurstemmen: {{ regel ? `${regel.naam} in ${winkel.manifest.naam}` : winkel.manifest.naam }}</h1>
    <p class="section-sub">
      Wat elke kandidaat bij een raadsverkiezing haalde, en in welke buurten een kandidaat het beter doet dan je op grond van
      de lijst zou verwachten.
    </p>

    <div v-if="keuzes.length" class="filterrij geen-druk">
      <div class="veld">
        <span id="vklabel">Raadsverkiezing</span>
        <div class="pillen" role="group" aria-labelledby="vklabel">
          <button
            v-for="v in keuzes" :key="v.id" type="button" class="pil" :aria-pressed="regel?.id === v.id" :title="v.naam"
            @click="winkel.kiesVerkiezing(v.id)"
          >{{ v.datum.slice(0, 4) }}</button>
        </div>
      </div>
      <div v-if="gegevens && lijst" class="veld">
        <label for="lijstkiezer">Lijst</label>
        <select id="lijstkiezer" :value="lijst.nr" @change="kiesLijstNr(Number(($event.target as HTMLSelectElement).value))">
          <option v-for="l in gegevens.lijsten" :key="l.nr" :value="l.nr">{{ l.nr }}. {{ l.naam }}</option>
        </select>
      </div>
    </div>

    <p v-if="regel && winkel.verkiezing && winkel.verkiezing.id !== regel.id" class="melding info" role="note">
      Van {{ winkel.verkiezing.naam }} staan hier geen stemmen per kandidaat<template v-if="winkel.verkiezing.soort !== 'GR'">: die
      zijn er alleen van raadsverkiezingen</template><template v-else>: de Kiesraad heeft ze van die verkiezing niet per
      kandidaat gepubliceerd</template>. Je ziet {{ regel.naam }}.
    </p>

    <div v-if="!regel" class="card" style="margin-top: 16px">
      <h2>Geen stemmen per kandidaat voor {{ winkel.manifest.naam }}</h2>
      <p class="toelichting">
        Van deze gemeente staan (nog) geen uitslagen per kandidaat in het dashboard. Ze bestaan alleen voor
        gemeenteraadsverkiezingen. De uitslag per lijst staat op de pagina
        <RouterLink :to="{ name: 'uitslag', params: { gemeente: winkel.manifest.slug }, query: route.query.v ? { v: route.query.v } : {} }">Uitslag</RouterLink>.
      </p>
    </div>
    <p v-else-if="bezig" class="gedempt" role="status" style="margin-top: 16px">Gegevens laden…</p>
    <div v-else-if="fout === 'ontbreekt'" class="card" role="alert" style="margin-top: 16px">
      <h2>Geen stemmen per kandidaat voor {{ regel.naam }}</h2>
      <p class="toelichting">
        Het bestand met de kandidaten van deze verkiezing in {{ winkel.manifest.naam }} is niet gevonden.
        <template v-if="keuzes.length > 1">Kies hierboven een andere raadsverkiezing.</template>
      </p>
    </div>
    <div v-else-if="fout" class="melding" role="alert">
      <span>De gegevens konden niet worden geladen. Probeer het later opnieuw.</span>
      <button class="knop geen-druk" type="button" @click="poging += 1">Opnieuw proberen</button>
    </div>

    <template v-else-if="gegevens && lijst">
      <p v-if="!gegevens.heeft_namen" class="melding info" role="note">
        Bij deze verkiezing heeft de Kiesraad geen kandidatenlijst met namen gepubliceerd; de kandidaten staan op nummer.
      </p>
      <p v-if="!gegevens.heeft_gekozenen" class="melding info" role="note">
        Van deze verkiezing is geen officiële lijst van gekozen raadsleden beschikbaar. Daarom staat er niet bij wie gekozen is,
        alleen wie de voorkeurdrempel haalde.
      </p>

      <div class="rooster twee">
        <section class="card">
          <h2 class="lijstkop"><span class="stip" :style="{ background: kleur }" aria-hidden="true"></span>{{ lijst.naam }}</h2>
          <p class="toelichting">
            {{ getal(lijst.stemmen) }} stemmen<span v-if="lijst.zetels !== null && lijst.zetels !== undefined">, {{ lijst.zetels }} {{ lijst.zetels === 1 ? 'zetel' : 'zetels' }}</span>.
            <span v-if="gegevens.voorkeurdrempel.stemmen">
              Wie meer dan {{ decimaal(gegevens.voorkeurdrempel.stemmen) }} stemmen haalt<template v-if="gegevens.voorkeurdrempel.procent !== null"> ({{ gegevens.voorkeurdrempel.procent }}% van de kiesdeler)</template>
              is met voorkeurstemmen gekozen, zolang de lijst zetels heeft.
            </span>
            Het percentage is het aandeel binnen de lijst. Klik op een kandidaat voor de buurten.
          </p>
          <Staven :staven="staven" kiesbaar :gekozen="String(kandidaatNr)" @kies="kandidaatNr = Number($event)" />
          <details class="uitklap">
            <summary>Tabel met alle kandidaten</summary>
            <div class="tabel-wrap">
              <table class="tabel">
                <thead><tr><th class="getal">Nr.</th><th>Kandidaat</th><th>Woonplaats</th><th class="getal">Stemmen</th><th class="getal">Aandeel binnen de lijst</th><th>Status</th></tr></thead>
                <tbody>
                  <tr v-for="k in rijen" :key="k.nr">
                    <td class="getal">{{ k.nr }}</td>
                    <td>{{ k.naam }}</td>
                    <td>{{ k.woonplaats ?? '–' }}</td>
                    <td class="getal">{{ getal(k.stemmen) }}</td>
                    <td class="getal">{{ procent(k.aandeel) }}</td>
                    <td>{{ k.status }}</td>
                  </tr>
                </tbody>
                <tfoot><tr><td></td><td>Totaal</td><td></td><td class="getal">{{ getal(lijst.stemmen) }}</td><td class="getal"></td><td></td></tr></tfoot>
              </table>
            </div>
          </details>
        </section>

        <section v-if="kandidaat" class="card">
          <h2>{{ kandidaat.naam }} per buurt</h2>
          <p class="toelichting">
            {{ getal(kandidaat.stemmen) }} stemmen, {{ procent(gemiddeld) }} van de lijst. Per buurt: het aandeel van de lijststemmen dat naar deze kandidaat ging.
            Het streepje is het gemiddelde over de gemeente; de laatste kolom het verschil in procentpunten.
          </p>
          <Staven
            v-if="buurtstaven.length" :staven="buurtstaven" :max="Math.max(gemiddeld, ...buurtstaven.map((s) => s.waarde))"
            merk-uitleg="Het streepje is het aandeel van de kandidaat binnen de lijst in de hele gemeente"
          />
          <p v-else class="gedempt" style="margin-top: 12px">De lijst kreeg in geen enkele buurt met een gewoon stembureau stemmen.</p>
          <p class="toelichting" style="margin-top: 8px">
            Een stembureau is geen buurt: je mag overal in de gemeente stemmen, dus dit zegt waar op de kandidaat gestemd is,
            niet waar zijn kiezers wonen. Bij weinig lijststemmen in een buurt zegt een afwijking weinig: een paar stemmen
            maken dan al procenten verschil.
          </p>
        </section>
      </div>

      <section v-if="kandidaat" class="card" style="margin-top: 16px">
        <h2>{{ kandidaat.naam }} per stembureau</h2>
        <p class="toelichting">
          Alle stembureaus van deze verkiezing. Een stembureau met een aanduiding erachter, zoals een station of een
          briefstembureau, trekt kiezers uit de hele gemeente en telt daarom niet mee in de cijfers per buurt.
        </p>
        <div class="tabel-wrap">
          <table class="tabel">
            <thead><tr><th>Stembureau</th><th>Buurt</th><th class="getal">Stemmen kandidaat</th><th class="getal">Stemmen lijst</th><th class="getal">Aandeel binnen de lijst</th></tr></thead>
            <tbody>
              <tr v-for="r in perBureau" :key="r.id">
                <td>{{ r.naam }} <span v-if="r.bijzonder" class="badge" :title="winkel.manifest.soorten_stembureau[r.soort]">{{ r.soort }}</span></td>
                <td>{{ r.buurtnaam }}</td>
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
</template>

<style scoped>
tfoot td { border-top: 2px solid var(--border-sterk); font-weight: 600; }
.melding .knop { margin-left: auto; flex: none; }
.lijstkop { display: flex; align-items: center; gap: 8px; }
</style>
