<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Aantekeningen from '../components/Aantekeningen.vue'
import BronVermelding from '../components/BronVermelding.vue'
import VerkiezingKiezer from '../components/VerkiezingKiezer.vue'
import Zetelbalk, { type Zetelblok } from '../components/Zetelbalk.vue'
import { decimaal, getal, procent } from '../lib/opmaak.ts'
import { aangekondigd, samenNaarAdres, samenUitAdres, zelfdeLijsten } from '../lib/samen.ts'
import { marges, stelselVoor, verdeel } from '../lib/zetels.ts'
import { useGemeente } from '../stores/gemeente.ts'

const winkel = useGemeente()
const route = useRoute()
const router = useRouter()

const isRaad = computed(() => winkel.verkiezing?.soort === 'GR' && !!winkel.uitslag?.zetels)
/** Het zetelaantal van de raad: van deze raadsverkiezing, anders van de laatste. */
const raadszetels = computed(() => {
  if (isRaad.value) return winkel.uitslag!.zetels!.aantal
  const raden = winkel.verkiezingen.filter((v) => v.soort === 'GR' && v.zetels)
  return raden.length ? raden[raden.length - 1].zetels! : 0
})

interface Regel { nr: number; naam: string; kort: string; kleur: string; stemmen: number; kandidaten?: number; officieel?: number }
const regels = computed<Regel[]>(() => (winkel.uitslag?.lijsten ?? []).map((lijst) => {
  const partij = winkel.partijen.get(lijst.partij)
  return {
    nr: lijst.nr, naam: partij?.naam ?? lijst.naam, kort: partij?.kort ?? lijst.naam, kleur: partij?.kleur ?? '#888888',
    stemmen: lijst.stemmen, kandidaten: isRaad.value ? lijst.kandidaten : undefined, officieel: lijst.zetels,
  }
}))
/** Het aantal kandidaten begrenst de zetels van een lijst; alleen bekend bij raadsverkiezingen. */
const plafond = (lijst: { kandidaten?: number }[]) => (lijst.every((r) => r.kandidaten !== undefined) ? lijst.map((r) => r.kandidaten!) : undefined)

const basis = computed(() => verdeel(regels.value.map((r) => r.stemmen), raadszetels.value, undefined, plafond(regels.value)))
const basisMarges = computed(() => marges(regels.value.map((r) => r.stemmen), raadszetels.value, undefined, plafond(regels.value)))

const tabel = computed(() => {
  const vol = new Map<number, number>()
  for (const stap of basis.value.stappen) if (stap.soort === 'vol') vol.set(stap.lijst, stap.aantal ?? 0)
  const geldig = winkel.uitslag?.geldig ?? 0
  return regels.value.map((r, i) => ({
    ...r, aandeel: geldig ? r.stemmen / geldig : 0,
    vol: vol.get(i) ?? 0, rest: basis.value.zetels[i] - (vol.get(i) ?? 0), totaal: basis.value.zetels[i],
    marge: basisMarges.value[i],
  })).sort((a, b) => b.stemmen - a.stemmen)
})
/** De berekening wijkt af van de vastgestelde uitslag (loting, lijstencombinaties). */
const wijktAf = computed(() => isRaad.value && tabel.value.some((r) => r.officieel !== undefined && r.officieel !== r.totaal))
const toonOfficieel = computed(() => isRaad.value && wijktAf.value)

const reststappen = computed(() => basis.value.stappen.filter((s) => s.soort !== 'vol').map((stap, i) => {
  const lijst = regels.value[stap.lijst]
  if (stap.soort === 'meerderheid') {
    return { nr: i + 1, naam: lijst.naam, kleur: lijst.kleur, uitleg: `volstrekte meerderheid van de stemmen: krijgt de laatst toegewezen restzetel van ${regels.value[stap.van!].naam}` }
  }
  const waarde = decimaal(stap.waarde)
  return {
    nr: i + 1, naam: lijst.naam, kleur: lijst.kleur,
    uitleg: (stap.soort === 'overschot' ? `grootste overschot: ${waarde} stemmen over na de volle zetels` : `grootste gemiddelde: ${waarde} stemmen per zetel als de lijst er één bij krijgt`)
      + (stap.loting ? ' — gelijke stand; in het echt beslist het lot' : ''),
  }
}))

const officieleBlokken = computed<Zetelblok[]>(() => tabel.value.map((r) => ({
  sleutel: String(r.nr), naam: r.naam, kort: r.kort, kleur: r.kleur, zetels: isRaad.value ? r.officieel ?? r.totaal : r.totaal,
})))

// --- Wat als: ander zetelaantal, lijsten samen ---
const simZetels = ref(0)
const samen = ref<number[]>([])

// De keuze staat ook in het adres, als partij-id's (?samen=groenlinks,pvda):
// zo is 'deze partijen als één lijst' een link die je kunt delen. Een partij-id
// geldt bij elke verkiezing; wat bij de gekozen verkiezing niet apart meedeed
// wordt overgeslagen, maar blijft in het adres staan tot de bezoeker zelf iets
// kiest. Wisselt die van verkiezing, dan gaat de keuze mee waar ze past.
const partijlijst = computed(() => winkel.manifest?.partijen ?? [])
const lijstnrs = computed(() => regels.value.map((r) => r.nr))
const uitAdres = () => (winkel.verkiezingId ? samenUitAdres(route.query.samen, partijlijst.value, winkel.verkiezingId, lijstnrs.value) : [])
watch([() => winkel.verkiezingId, () => winkel.slug, raadszetels], () => { simZetels.value = raadszetels.value; samen.value = uitAdres() }, { immediate: true })
// Terug-knop, of een adres dat met de hand is aangepast.
watch(() => route.query.samen, () => {
  const nrs = uitAdres()
  if (!zelfdeLijsten(nrs, samen.value)) samen.value = nrs
})
// Alleen schrijven als de bezoeker iets anders koos dan het adres al zegt.
// Daardoor schrijft een wissel van verkiezing hier niets en botst dit niet met
// de GemeenteSchil, die op dat moment ?v= bijwerkt.
watch(samen, (nrs) => {
  if (!winkel.verkiezingId || zelfdeLijsten(nrs, uitAdres())) return
  const query = { ...route.query }
  const tekst = samenNaarAdres(nrs, partijlijst.value, winkel.verkiezingId)
  if (tekst) query.samen = tekst
  else delete query.samen
  router.replace({ query })
})

/** Aangekondigde samenvoegingen waarvan de partijen bij deze verkiezing nog apart meededen: één klik in plaats van vinkjes zoeken. */
const knoppen = computed(() => (winkel.verkiezingId ? aangekondigd(partijlijst.value, winkel.verkiezingId, lijstnrs.value) : [])
  .map((a) => ({ ...a, aan: zelfdeLijsten(a.nrs, samen.value), delen: a.onderdelen.map((o) => o.naam).join(' + ') })))
function kiesSamenvoeging(nrs: number[], aan: boolean) { samen.value = aan ? [] : [...nrs] }
const geldigAantal = computed(() => Number.isInteger(simZetels.value) && simZetels.value >= 1 && simZetels.value <= 150)
const gewijzigd = computed(() => simZetels.value !== raadszetels.value || samen.value.length >= 2)

interface Simregel { sleutel: string; naam: string; kort: string; kleur: string; stemmen: number; kandidaten?: number; nu: number; nrs: number[] }
const simRegels = computed<Simregel[]>(() => {
  const nu = new Map(tabel.value.map((r) => [r.nr, isRaad.value ? r.officieel ?? r.totaal : r.totaal]))
  const los: Simregel[] = regels.value.filter((r) => samen.value.length < 2 || !samen.value.includes(r.nr)).map((r) => ({
    sleutel: String(r.nr), naam: r.naam, kort: r.kort, kleur: r.kleur, stemmen: r.stemmen, kandidaten: r.kandidaten, nu: nu.get(r.nr) ?? 0, nrs: [r.nr],
  }))
  if (samen.value.length < 2) return los
  const delen = regels.value.filter((r) => samen.value.includes(r.nr)).sort((a, b) => b.stemmen - a.stemmen)
  // Precies de lijsten van een aangekondigde samenvoeging: dan heeft de gezamenlijke lijst al een naam en een kleur.
  const bekend = knoppen.value.find((k) => k.aan)?.partij
  const plus = delen.map((d) => d.kort).join(' + ')
  return [...los, {
    sleutel: 'samen', naam: bekend?.naam ?? plus, kort: bekend?.kort ?? plus, kleur: bekend?.kleur ?? delen[0].kleur,
    stemmen: delen.reduce((a, d) => a + d.stemmen, 0),
    kandidaten: delen.every((d) => d.kandidaten !== undefined) ? delen.reduce((a, d) => a + d.kandidaten!, 0) : undefined,
    nu: delen.reduce((a, d) => a + (nu.get(d.nr) ?? 0), 0), nrs: delen.map((d) => d.nr),
  }]
})
const sim = computed(() => {
  if (!geldigAantal.value) return null
  const uitkomst = verdeel(simRegels.value.map((r) => r.stemmen), simZetels.value, undefined, plafond(simRegels.value))
  return {
    ...uitkomst,
    regels: simRegels.value.map((r, i) => ({ ...r, straks: uitkomst.zetels[i], verschil: uitkomst.zetels[i] - r.nu }))
      .sort((a, b) => b.stemmen - a.stemmen),
  }
})
// Lijsten zonder zetel, nu en in het rekenvoorbeeld, maken de tabel bij een Kamerverkiezing drie keer zo lang zonder iets te zeggen.
const simZichtbaar = computed(() => (sim.value?.regels ?? []).filter((r) => r.nu > 0 || r.straks > 0 || r.nrs.length > 1))
const simVerborgen = computed(() => (sim.value?.regels.length ?? 0) - simZichtbaar.value.length)
const simBlokken = computed<Zetelblok[]>(() => (sim.value?.regels ?? []).map((r) => ({ sleutel: r.sleutel, naam: r.naam, kort: r.kort, kleur: r.kleur, zetels: r.straks })))
const stelselnaam = (stelsel: string) => (stelsel === 'gemiddelden' ? 'grootste gemiddelden' : 'grootste overschotten')
const metTeken = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0')
</script>

<template>
  <template v-if="winkel.manifest && winkel.uitslag && winkel.verkiezing">
    <h1 class="section-title">Zetels: {{ winkel.verkiezing.naam }} in {{ winkel.manifest.naam }}</h1>
    <p v-if="isRaad" class="section-sub">
      De zetelverdeling zoals vastgesteld, de berekening erachter, en hoe dicht elke lijst bij een zetel meer of minder zat.
    </p>
    <p v-else class="section-sub">
      Dit was geen raadsverkiezing. Hieronder staat wat deze uitslag in {{ winkel.manifest.naam }} zou betekenen
      <strong>als er de gemeenteraad mee gekozen was</strong> ({{ raadszetels }} zetels): een rekenvoorbeeld, geen uitslag.
    </p>

    <div class="filterrij geen-druk"><VerkiezingKiezer /></div>

    <template v-if="raadszetels">
      <Aantekeningen v-if="isRaad" :aantekeningen="winkel.uitslag.aantekeningen?.filter((a) => a.soort.startsWith('afwijking') || a.soort === 'loting' || a.soort.includes('zetel'))" />
      <div v-if="isRaad && winkel.uitslag.zetels?.combinaties?.length" class="melding info" role="note">
        Bij deze verkiezing bestonden lijstencombinaties nog: lijsten konden hun stemmen samenleggen voor de restzetels. De berekening
        hieronder rekent zonder die combinaties en kan daardoor van de vastgestelde verdeling afwijken.
      </div>

      <section class="card" style="margin-top: 16px">
        <h2>{{ isRaad ? 'De raad' : 'Als dit de raad was' }}</h2>
        <p class="toelichting">
          {{ raadszetels }} zetels, verdeeld volgens het stelsel van de {{ stelselnaam(basis.stelsel) }}
          ({{ raadszetels >= 19 ? 'raden met 19 zetels of meer' : 'raden met minder dan 19 zetels' }}).
          Kiesdeler: {{ decimaal(basis.kiesdeler) }} stemmen per zetel.
        </p>
        <Zetelbalk :blokken="officieleBlokken" :totaal="raadszetels" :label="isRaad ? 'Zetelverdeling' : 'Berekende zetelverdeling'" />
      </section>

      <section class="card" style="margin-top: 16px">
        <h2>De berekening</h2>
        <p class="toelichting">
          Eerst krijgt elke lijst een zetel voor elke keer dat ze de kiesdeler haalt (volle zetels). De zetels die dan over zijn,
          de restzetels, gaan één voor één naar
          {{ basis.stelsel === 'gemiddelden' ? 'de lijst met het grootste gemiddelde aantal stemmen per zetel' : 'de lijsten met het grootste overschot, mits ze minstens 75% van de kiesdeler haalden' }}.
        </p>
        <div class="tabel-wrap">
          <table class="tabel">
            <thead>
              <tr>
                <th>Lijst</th><th class="getal">Stemmen</th><th class="getal">Aandeel</th><th class="getal">Volle zetels</th>
                <th class="getal">Restzetels</th><th class="getal">{{ toonOfficieel ? 'Berekend' : 'Zetels' }}</th>
                <th v-if="toonOfficieel" class="getal">Vastgesteld</th>
                <th class="getal">Stemmen tot een zetel erbij</th><th class="getal">Marge op de laatste zetel</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in tabel" :key="r.nr">
                <td><span class="naamcel"><span class="stip" :style="{ background: r.kleur }"></span>{{ r.naam }}</span></td>
                <td class="getal">{{ getal(r.stemmen) }}</td>
                <td class="getal">{{ procent(r.aandeel) }}</td>
                <td class="getal">{{ r.vol }}</td>
                <td class="getal">{{ r.rest }}</td>
                <td class="getal"><strong>{{ r.totaal }}</strong></td>
                <td v-if="toonOfficieel" class="getal"><strong>{{ r.officieel ?? '–' }}</strong></td>
                <td class="getal">{{ getal(r.marge.totVolgendeZetel) }}</td>
                <td class="getal">{{ getal(r.marge.margeLaatsteZetel) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="toelichting">
          'Stemmen tot een zetel erbij' is het aantal extra stemmen waarmee de lijst een zetel had gewonnen, als alle andere lijsten
          gelijk waren gebleven. 'Marge op de laatste zetel' is hoeveel stemmen de lijst had kunnen missen voordat ze er een verloor.
        </p>

        <template v-if="reststappen.length">
          <h3 style="margin-top: 16px">De restzetels, in volgorde</h3>
          <ol class="stappen">
            <li v-for="stap in reststappen" :key="stap.nr">
              <span class="stip" :style="{ background: stap.kleur }"></span><strong>{{ stap.naam }}</strong>
              <span class="gedempt"> — {{ stap.uitleg }}</span>
            </li>
          </ol>
        </template>
        <p v-if="basis.uitgeput.length" class="toelichting">
          {{ basis.uitgeput.map((i) => regels[i].naam).join(', ') }} had minder kandidaten dan zetels waar de lijst recht op had; de overige zetels gingen naar andere lijsten.
        </p>
      </section>

      <section class="card" style="margin-top: 16px">
        <h2>Wat als…</h2>
        <p class="toelichting">
          Reken dezelfde stemmen opnieuw door met een ander aantal zetels, of met lijsten die als één lijst hadden meegedaan.
          Dit telt alleen stemmen op: of kiezers een gezamenlijke lijst ook echt hadden gevolgd, weet niemand.
        </p>
        <div class="filterrij geen-druk" style="margin-top: 12px">
          <div class="veld">
            <label for="simzetels">Aantal zetels</label>
            <input id="simzetels" v-model.number="simZetels" type="number" min="1" max="150" step="1" style="width: 90px" />
          </div>
          <div class="veld" style="flex: 1 1 280px">
            <span id="samenlabel">Samen op één lijst (kies er twee of meer)</span>
            <div class="pillen" role="group" aria-labelledby="samenlabel">
              <label v-for="r in tabel" :key="r.nr" class="pil vink" :class="{ aan: samen.includes(r.nr) }">
                <input v-model="samen" type="checkbox" :value="r.nr" />
                <span class="stip" :style="{ background: r.kleur }"></span>{{ r.kort }}
              </label>
            </div>
          </div>
          <div v-if="knoppen.length" class="veld">
            <span id="aangekondigdlabel">Aangekondigde samenvoeging</span>
            <div class="pillen" role="group" aria-labelledby="aangekondigdlabel">
              <button
                v-for="k in knoppen" :key="k.partij.id" type="button" class="knop" :aria-pressed="k.aan" :title="`${k.partij.naam}: ${k.delen}`"
                @click="kiesSamenvoeging(k.nrs, k.aan)"
              >
                <span class="stip" :style="{ background: k.partij.kleur }"></span>{{ k.partij.kort }} als één lijst
              </button>
            </div>
          </div>
          <button v-if="gewijzigd" type="button" class="knop" @click="simZetels = raadszetels; samen = []">Terugzetten</button>
        </div>
        <p v-for="k in knoppen.filter((x) => x.aan)" :key="k.partij.id" class="toelichting" style="margin-top: 10px">
          {{ k.partij.naam }} bestaat hier uit {{ k.delen }}, die bij deze verkiezing nog apart meededen. De optelsom is een bovengrens:
          een samenvoeging houdt zelden elke kiezer vast.
        </p>

        <p v-if="!geldigAantal" class="melding" role="alert">Vul een heel aantal zetels in van 1 tot 150.</p>
        <template v-else-if="sim">
          <p class="toelichting" style="margin-top: 12px">
            {{ simZetels }} zetels, {{ stelselnaam(sim.stelsel) }}<span v-if="stelselVoor(simZetels) !== basis.stelsel"> — let op: bij dit aantal geldt het andere stelsel</span>.
            Kiesdeler {{ decimaal(sim.kiesdeler) }}.<span v-if="sim.loting"> Er is een gelijke stand; in het echt beslist het lot.</span>
          </p>
          <Zetelbalk :blokken="simBlokken" :totaal="simZetels" label="Zetelverdeling in dit rekenvoorbeeld" />
          <div class="tabel-wrap">
            <table class="tabel">
              <thead><tr><th>Lijst</th><th class="getal">Stemmen</th><th class="getal">{{ isRaad ? 'Nu' : 'Basis' }}</th><th class="getal">Rekenvoorbeeld</th><th class="getal">Verschil</th></tr></thead>
              <tbody>
                <tr v-for="r in simZichtbaar" :key="r.sleutel">
                  <td><span class="naamcel"><span class="stip" :style="{ background: r.kleur }"></span>{{ r.naam }}</span></td>
                  <td class="getal">{{ getal(r.stemmen) }}</td>
                  <td class="getal">{{ r.nu }}</td>
                  <td class="getal"><strong>{{ r.straks }}</strong></td>
                  <td class="getal" :class="r.verschil > 0 ? 'plus' : r.verschil < 0 ? 'min' : 'gedempt'">{{ metTeken(r.verschil) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="simVerborgen" class="toelichting">{{ simVerborgen }} {{ simVerborgen === 1 ? 'lijst' : 'lijsten' }} zonder zetel {{ simVerborgen === 1 ? 'is' : 'zijn' }} weggelaten.</p>
        </template>
      </section>
    </template>
    <p v-else class="melding info">Van deze gemeente is geen zetelaantal van de raad bekend; daarom is er niets door te rekenen.</p>

    <BronVermelding :bronnen="['kiesraad']" extra="Rekenregels: Kieswet, hoofdstuk P." />
  </template>
</template>

<style scoped>
.stappen { margin: 8px 0 0; padding-left: 22px; display: grid; gap: 6px; font-size: 14px; }
.stappen .stip { display: inline-block; margin-right: 6px; }
.vink { cursor: pointer; }
.vink input { position: absolute; opacity: 0; pointer-events: none; }
.vink.aan { background: var(--surface2); border-color: var(--border-sterk); color: var(--text); }
.vink:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
