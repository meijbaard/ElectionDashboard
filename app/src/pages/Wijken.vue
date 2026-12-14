<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import BronVermelding from '../components/BronVermelding.vue'
import Spreiding, { type Spreidpunt } from '../components/Spreiding.vue'
import Staven, { type Staaf } from '../components/Staven.vue'
import VerkiezingKiezer from '../components/VerkiezingKiezer.vue'
import { laadWijkprofiel } from '../lib/data.ts'
import { metEenheid, procent, verschil } from '../lib/opmaak.ts'
import type { VerkiezingRegel, Wijkprofiel } from '../lib/soorten.ts'
import { aandeelVanPartij, buurtcijfers, standVanPartij, veranderingPerBuurt, type Waaromniet } from '../lib/uitslag.ts'
import { useGemeente } from '../stores/gemeente.ts'
import { token, useThema } from '../stores/thema.ts'

const winkel = useGemeente()
const thema = useThema()
const profiel = shallowRef<Wijkprofiel | null>(null)
const fout = ref(false)
const indicatorId = ref('inwoners')
// De keuze 'verschuiving van een partij' staat in dezelfde lijst als de CBS-kenmerken, in een eigen groep.
// Het laatst gekozen CBS-kenmerk blijft bewaard voor de spreidingsgrafiek onderaan.
const VERSCHUIVING = 'verkiezing:verschuiving'
const metVerschuiving = computed(() => indicatorId.value === VERSCHUIVING)
const cbsId = ref('inwoners')
watch(indicatorId, (id) => { if (id !== VERSCHUIVING) cbsId.value = id })
const partijId = ref<string | null>(null)
const gekozen = ref<string | null>(null)

async function laad() {
  if (!winkel.slug) return
  fout.value = false
  try { profiel.value = await laadWijkprofiel(winkel.slug) } catch { profiel.value = null; fout.value = true }
}
onMounted(laad)
watch(() => winkel.slug, () => { gekozen.value = null; laad() })

const indicator = computed(() => profiel.value?.indicatoren.find((i) => i.id === cbsId.value) ?? profiel.value?.indicatoren[0] ?? null)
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

// --- Verschuiving van een partij ---
// Per buurt de verandering in aandeel tussen twee verkiezingen van dezelfde
// soort, min die in de vergelijkbare buurten samen: plus is een buurt waar de
// partij het beter deed dan in die buurten samen. Alleen buurten die beide keren
// evenveel eigen gewone stembureaus hadden, zoals op de pagina Door de jaren.
// De maatstaf is niet de hele gemeente: die telt ook stations, vervroegd stemmen
// en bijzondere stembureaus, en dan zou een buurt tegen andere stemmen afgezet
// worden dan ze zelf telt. Kansenkaart en raad-tegen-Kamer doen het net zo.
const paren = computed(() => {
  const uit: { sleutel: string; toen: VerkiezingRegel; nu: VerkiezingRegel }[] = []
  const lijst = winkel.verkiezingen
  lijst.forEach((nu, k) => {
    const toen = lijst.slice(0, k).filter((v) => v.soort === nu.soort).at(-1)
    if (toen && winkel.uitslagen[toen.id] && winkel.uitslagen[nu.id]) uit.push({ sleutel: `${toen.id}>${nu.id}`, toen, nu })
  })
  return uit.reverse()
})
const paarSleutel = ref<string | null>(null)
// Standaard de laatste twee raadsverkiezingen: daar gaat dit dashboard het eerst over.
watch(paren, (lijst) => {
  if (!lijst.some((p) => p.sleutel === paarSleutel.value)) paarSleutel.value = (lijst.find((p) => p.nu.soort === 'GR') ?? lijst[0])?.sleutel ?? null
}, { immediate: true })
const paar = computed(() => paren.value.find((p) => p.sleutel === paarSleutel.value) ?? null)

const veranderingen = computed(() => {
  const m = winkel.manifest
  const p = paar.value
  if (!m || !p) return null
  const toen = { id: p.toen.id, uitslag: winkel.uitslagen[p.toen.id] }
  const nu = { id: p.nu.id, uitslag: winkel.uitslagen[p.nu.id] }
  const v = veranderingPerBuurt(m, m.partijen, toen, nu)
  // Grootste partij van nu bovenaan de keuzelijst.
  const stemmenNu = (id: string) => standVanPartij(winkel.partijen.get(id)!, nu.id, nu.uitslag)?.stemmen ?? 0
  return { ...v, partijen: [...v.partijen].sort((a, b) => stemmenNu(b.id) - stemmenNu(a.id)) }
})
const verschuivingPartijId = ref<string | null>(null)
watch(veranderingen, (v) => {
  const lijst = v?.partijen ?? []
  if (lijst.some((p) => p.id === verschuivingPartijId.value)) return
  // Standaard de grootste partij die nu een eigen lijst had: een optelsom van partijen die apart meededen is een minder voor de hand liggend begin.
  const nu = paar.value?.nu.id
  const eigen = lijst.find((p) => nu && !p.lijsten[nu]?.via)
  verschuivingPartijId.value = (eigen ?? lijst[0])?.id ?? null
}, { immediate: true })
const verschuivingPartij = computed(() => veranderingen.value?.partijen.find((p) => p.id === verschuivingPartijId.value) ?? null)

const redenTekst = (reden: Waaromniet) => {
  const p = paar.value
  if (reden === 'geen-stembureau-toen') return `geen eigen stembureau bij ${p?.toen.naam}`
  if (reden === 'geen-stembureau-nu') return `geen eigen stembureau bij ${p?.nu.naam}`
  if (reden === 'ander-aantal') return 'een ander aantal stembureaus'
  return 'geen geldige stemmen bij een van beide'
}
/** Per buurt met een eigen stembureau: de verandering, die t.o.v. de buurten samen, of waarom er geen cijfer is. */
const verschuivingen = computed(() => {
  const v = veranderingen.value
  const p = verschuivingPartij.value
  if (!v || !p) return []
  const samen = v.buurtenSamen?.[p.id] ?? null
  return v.buurten.map((b) => {
    const eigen = b.waaromNiet ? null : b.verandering[p.id]
    return { code: b.buurt, naam: winkel.buurtnaam.get(b.buurt) ?? b.buurt, eigen, tovSamen: eigen === null || samen === null ? null : eigen - samen, reden: b.waaromNiet ? redenTekst(b.waaromNiet) : null }
  })
    // Zoals de staven: van meest boven naar meest onder de buurten samen, de buurten zonder cijfer onderaan.
    .sort((a, b) => (b.tovSamen ?? -Infinity) - (a.tovSamen ?? -Infinity) || a.naam.localeCompare(b.naam))
})
const verschuivingStaven = computed<Staaf[]>(() => {
  void thema.versie
  return verschuivingen.value
    .filter((r): r is typeof r & { tovSamen: number } => r.tovSamen !== null)
    .sort((a, b) => b.tovSamen - a.tovSamen)
    // Twee tinten en grijs rond nul, zoals de verschilkaart; het getal met teken staat er altijd naast.
    .map((r) => ({
      sleutel: r.code, naam: r.naam, waarde: r.tovSamen, tekst: verschil(r.tovSamen),
      kleur: token(Math.abs(r.tovSamen) < 0.05 ? '--verschil-midden' : r.tovSamen > 0 ? '--verschil-hoog' : '--verschil-laag'),
    }))
})
const zonderStembureau = computed(() => {
  const met = new Set(verschuivingen.value.map((r) => r.code))
  return (winkel.manifest?.buurten ?? []).filter((b) => !met.has(b.code)).map((b) => b.naam)
})
const jaren = (p: { toen: VerkiezingRegel; nu: VerkiezingRegel }) => `${p.toen.datum.slice(0, 4)}→${p.nu.datum.slice(0, 4)}`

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

interface Profielregel {
  id: string
  naam: string
  eenheid: string
  jaar: number
  buurt: number | null
  gemeente: number | null
  toon: (waarde: number | null) => string
}
const profielregels = computed(() => {
  if (!profiel.value || !winkel.manifest) return []
  const buurt = gekozen.value ? profiel.value.gebieden[gekozen.value] ?? {} : null
  const gemeente = profiel.value.gebieden[winkel.manifest.code] ?? {}
  const regels: { naam: string; regels: Profielregel[] }[] = groepen.value.map((g) => ({
    naam: g.naam,
    regels: g.indicatoren.map((i) => ({
      id: i.id, naam: i.naam, eenheid: i.eenheid, jaar: i.jaar,
      buurt: buurt ? buurt[i.id] ?? null : null, gemeente: gemeente[i.id] ?? null, toon: (w: number | null) => metEenheid(w, i.eenheid),
    })),
  }))
  // Bij de verschuiving staat die ook in het profiel: zo zie je haar naast de rest van de buurt.
  const p = verschuivingPartij.value
  if (metVerschuiving.value && p && paar.value && veranderingen.value) {
    const rij = gekozen.value ? verschuivingen.value.find((r) => r.code === gekozen.value) : null
    regels.unshift({ naam: 'Verkiezingen', regels: [{
      id: VERSCHUIVING, naam: `Verandering aandeel ${p.kort}, ${paar.value.nu.soort} ${jaren(paar.value)} (procentpunt)`, eenheid: 'procentpunt',
      jaar: Number(paar.value.nu.datum.slice(0, 4)), buurt: rij?.eigen ?? null, gemeente: veranderingen.value.gemeente[p.id] ?? null, toon: verschil,
    }] })
  }
  return regels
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
            <optgroup v-if="paren.length" label="Verkiezingen">
              <option :value="VERSCHUIVING">Verschuiving van een partij</option>
            </optgroup>
          </select>
        </div>
        <template v-if="metVerschuiving">
          <div class="veld">
            <label for="verschuivingpaar">Verkiezingen</label>
            <select id="verschuivingpaar" v-model="paarSleutel">
              <option v-for="p in paren" :key="p.sleutel" :value="p.sleutel">{{ p.toen.naam }} → {{ p.nu.naam }}</option>
            </select>
          </div>
          <div v-if="veranderingen?.partijen.length" class="veld">
            <label for="verschuivingpartij">Partij</label>
            <select id="verschuivingpartij" v-model="verschuivingPartijId">
              <option v-for="p in veranderingen.partijen" :key="p.id" :value="p.id">{{ p.naam }}</option>
            </select>
          </div>
        </template>
      </div>

      <div class="rooster twee">
        <section v-if="metVerschuiving && paar" class="card">
          <h2>Verschuiving {{ verschuivingPartij?.kort ?? '' }} per buurt, ten opzichte van de buurten samen</h2>
          <template v-if="verschuivingPartij && veranderingen">
            <p class="toelichting">
              Hoeveel het aandeel van {{ verschuivingPartij.naam }} in elke buurt veranderde van {{ paar.toen.naam }} naar {{ paar.nu.naam }},
              min de verandering in de buurten samen<template v-if="veranderingen.buurtenSamen"> ({{ verschil(veranderingen.buurtenSamen[verschuivingPartij.id]) }} procentpunt)</template>.
              'De buurten samen' zijn de stemmen van alle buurten met een cijfer hieronder bij elkaar opgeteld, toen en nu: zo telt de maatstaf dezelfde stemmen als de buurten zelf.
              Rechts van de lijn deed de partij het in de buurt beter dan in de buurten samen, links slechter. Klik op een buurt voor het hele profiel.
            </p>
            <Staven v-if="verschuivingStaven.length" :staven="verschuivingStaven" rond-nul kiesbaar :gekozen="gekozen" @kies="gekozen = $event" />
            <p v-else class="gedempt" style="margin-top: 12px">Geen buurt had beide keren evenveel eigen gewone stembureaus.</p>
            <div class="tabel-wrap">
              <table class="tabel">
                <thead><tr><th>Buurt</th><th class="getal">Verandering in de buurt</th><th class="getal">T.o.v. buurten samen</th></tr></thead>
                <tbody>
                  <tr v-for="r in verschuivingen" :key="r.code" :class="{ gedempt: r.eigen === null }">
                    <td>{{ r.naam }}<div v-if="r.reden" class="klein">geen cijfer: {{ r.reden }}</div></td>
                    <td class="getal">{{ verschil(r.eigen) }}</td>
                    <td class="getal">{{ verschil(r.tovSamen) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p class="toelichting">
              In procentpunt. Alleen buurten die bij beide verkiezingen evenveel eigen gewone stembureaus hadden krijgen een cijfer: komt er een stembureau bij of gaat er een weg,
              dan stemt er een ander deel van de omgeving en meet het verschil vooral dat. Stations, vervroegd stemmen en bijzondere stembureaus tellen niet mee, ook niet in de buurten samen:
              hun kiezers komen uit de hele gemeente. In de hele gemeente, met die stemmen erbij, veranderde het aandeel {{ verschil(veranderingen.gemeente[verschuivingPartij.id]) }} procentpunt.
              <template v-if="zonderStembureau.length">Geen eigen stembureau bij beide verkiezingen: {{ zonderStembureau.join(', ') }}.</template>
            </p>
          </template>
          <p v-else class="gedempt" style="margin-top: 12px">
            Geen partij deed bij beide verkiezingen met een eigen, volledige lijst mee. Partijen op een gezamenlijke lijst staan hier niet: die stemmen zijn niet van hen alleen.
          </p>
        </section>
        <section v-else class="card">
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
                  <td v-if="gekozenNaam" class="getal">{{ r.toon(r.buurt) }}</td>
                  <td class="getal">{{ r.toon(r.gemeente) }}</td>
                  <td class="getal gedempt">{{ r.jaar }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section v-if="!metVerschuiving && winkel.uitslag && winkel.verkiezing" class="card" style="margin-top: 16px">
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
.klein { font-size: 12px; }
.groep th { text-align: left; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); padding-top: 14px; }
</style>
