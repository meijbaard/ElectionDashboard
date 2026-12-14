<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink } from 'vue-router'
import BronVermelding from '../components/BronVermelding.vue'
import Kaart, { type Kaartpunt, type Vulling } from '../components/Kaart.vue'
import Kerncijfer from '../components/Kerncijfer.vue'
import PartijKop from '../components/PartijKop.vue'
import { laadGebieden, laadKansen } from '../lib/data.ts'
import { grootteschaal } from '../lib/kleur.ts'
import { decimaal, getal, procent, verschil } from '../lib/opmaak.ts'
import { usePartijdata } from '../lib/partijdata.ts'
import type { GebiedFeature, Kansbuurt, Landelijkebeweging, Typering } from '../lib/soorten.ts'
import { partijenMetDashboard } from '../lib/toegang.ts'
import { useGemeente } from '../stores/gemeente.ts'
import { useSessie } from '../stores/sessie.ts'
import { token, useThema } from '../stores/thema.ts'

const props = defineProps<{ gemeente: string; partij: string }>()
const winkel = useGemeente()
const thema = useThema()
const sessie = useSessie()
const { gegevens: kansen, fout, bezig } = usePartijdata(() => props.partij, laadKansen)

const gebieden = shallowRef<GebiedFeature[]>([])
const laag = ref<'typering' | 'potentieel'>('typering')
const gekozen = ref<string | null>(null)

async function laadKaart() {
  if (winkel.slug) gebieden.value = (await laadGebieden(winkel.slug)).features.filter((f) => f.properties.soort === 'buurt')
}
onMounted(laadKaart)
watch(() => winkel.slug, laadKaart)
watch(kansen, (k) => { gekozen.value = k?.buurten[0]?.code ?? null })

const naam = (id: string | null | undefined) => (id ? winkel.verkiezingen.find((v) => v.id === id)?.naam ?? id : '')
const VOLGORDE: Typering[] = ['winnen', 'mobiliseren', 'vasthouden', 'lage prioriteit']
// Vier soorten buurten, vier tinten. De naam staat er altijd bij: in de legenda, de tabel en de zwevende tekst.
const typekleur = computed<Record<Typering, string>>(() => {
  void thema.versie
  return { winnen: token('--serie-2'), mobiliseren: token('--serie-1'), vasthouden: token('--serie-3'), 'lage prioriteit': token('--border-sterk') }
})
const schaal = computed(() => {
  void thema.versie
  const waarden = (kansen.value?.buurten ?? []).map((b) => b.potentieel)
  return waarden.length ? grootteschaal(waarden, token('--schaal-licht'), token('--schaal-vol')) : null
})
const kleurVan = (b: Kansbuurt) => (laag.value === 'typering' ? typekleur.value[b.typering] : schaal.value?.kleur(b.potentieel) ?? null)

/** Bij welke buurt met stembureau een buurt hoort (zichzelf, of de buurt waar haar bewoners vermoedelijk stemmen). */
const anker = computed(() => {
  const uit = new Map<string, Kansbuurt>()
  for (const b of kansen.value?.buurten ?? []) {
    uit.set(b.code, b)
    for (const code of b.bedient) uit.set(code, b)
  }
  return uit
})

const vulling = computed<Record<string, Vulling>>(() => {
  const uit: Record<string, Vulling> = {}
  for (const buurt of winkel.manifest?.buurten ?? []) {
    const b = anker.value.get(buurt.code)
    if (!b) { uit[buurt.code] = { kleur: null, tekst: `${buurt.naam}\ngeen stembureau` }; continue }
    const eigen = b.code === buurt.code
    uit[buurt.code] = {
      kleur: kleurVan(b), afgeleid: !eigen,
      tekst: [buurt.naam, `${b.typering} · ${getal(b.potentieel)} stemmen in te halen`, eigen ? '' : `stemt vermoedelijk in ${b.naam}`].filter(Boolean).join('\n'),
    }
  }
  return uit
})
const punten = computed<Kaartpunt[]>(() => {
  const uitslag = kansen.value ? winkel.uitslagen[kansen.value.verkiezingen.nu] : null
  const teltMee = new Set(winkel.manifest?.telt_mee_in_buurt ?? [])
  return (uitslag?.stembureaus ?? []).filter((b) => b.punt).map((b) => ({ id: b.id, punt: b.punt!, naam: b.naam, gewoon: teltMee.has(b.soort) }))
})

const detail = computed(() => (gekozen.value ? anker.value.get(gekozen.value) ?? null : null))
const bedientNamen = (b: Kansbuurt) => b.bedient.map((c) => winkel.buurtnaam.get(c) ?? c)
const aantalPer = computed(() => VOLGORDE.map((t) => ({ typering: t, aantal: (kansen.value?.buurten ?? []).filter((b) => b.typering === t).length })).filter((r) => r.aantal))
const zekerheidTekst = { redelijk: 'redelijk', beperkt: 'beperkt', laag: 'laag' } as const

const lijstje = new Intl.ListFormat('nl', { type: 'conjunction' })
const opsomming = (delen: string[]) => lijstje.format(delen)
const metTeken = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0')
const zetelTekst = (n: number) => (n === 1 ? '1 zetel' : `${n} zetels`)

// --- Losse partij die landelijk op een gezamenlijke lijst stond ---
// Stemmen op zo'n lijst zijn niet van één partij. De pijplijn laat die
// verkiezingen daarom weg uit de vergelijking met landelijk en zegt hier welke
// het waren. De gezamenlijke kaart, waar die vergelijking wel zuiver is, is een
// link voor wie haar mag zien; de server beslist bij het openen alsnog.
const gezamenlijk = computed(() => {
  const g = kansen.value?.gezamenlijk_landelijk
  if (!g || !winkel.manifest) return null
  const kaart = partijenMetDashboard(winkel.manifest).some((p) => p.id === g.partij)
  return { ...g, tekst: opsomming(g.verkiezingen.map(naam)), kaart, mag: kaart && sessie.magPartij(winkel.manifest, g.partij) }
})
const eigenLandelijk = computed(() => opsomming((kansen.value?.verkiezingen.landelijk ?? []).map(naam)))
// Zonder 'gat' bij een buurt zijn er twee redenen, en ze vragen een andere
// uitleg. Is er geen enkele landelijke verkiezing waar de stemmen van de partij
// alleen zijn, dan ligt het aan de gezamenlijke lijst. Is die er wel, dan ligt
// het aan deze buurt (toen geen stembureau, of een ander aantal) en schrijft de
// pijplijn de reden bij de kanttekeningen van de buurt.
const aantalLandelijk = computed(() => kansen.value?.verkiezingen.landelijk.length ?? 0)
const ietsGeschat = computed(() => (kansen.value?.buurten ?? []).some((b) => b.onderdelen.mobilisatie?.aanhang_geschat))
// Twee scenario's voor de thuisblijvers. Een kansen.json van vóór deze uitbreiding
// heeft ze niet; dan blijft het bij het ene getal dat er altijd al stond.
const scenarioVan = (b: Kansbuurt, id: 'gemiddelde' | 'helft') => b.onderdelen.mobilisatie?.scenarios?.find((s) => s.id === id) ?? null
const heeftScenarios = computed(() => (kansen.value?.buurten ?? []).some((b) => b.onderdelen.mobilisatie?.scenarios?.length))

// --- Tegen de landelijke lijn ---
// Alleen duiding: de pijplijn rekent het niet mee in wat er in te halen is.
// Een kansen.json van vóór deze uitbreiding heeft het veld niet; dan staat er niets.
const bewegingVan = (b: Kansbuurt): Landelijkebeweging | null => b.onderdelen.landelijke_beweging ?? null
const heeftBeweging = computed(() => (kansen.value?.buurten ?? []).some((b) => bewegingVan(b)))
const bewegingGemeente = computed(() => kansen.value?.gemeentecijfers.landelijke_beweging ?? null)
/** Bij een partij die uit andere ontstond gaat 'landelijk' over heel Nederland, met haar onderdelen opgeteld. */
const landelijkHeelNL = computed(() => Boolean(kansen.value && winkel.partijen.get(kansen.value.partij.id)?.onderdelen?.length))
const omhoog = (punten: number) => (Math.round(punten * 10) === 0 ? 'gelijk gebleven' : `${decimaal(Math.abs(punten))} punt ${punten > 0 ? 'omhoog' : 'omlaag'}`)
const tegenLijn = (punten: number) => (Math.round(punten * 10) === 0 ? 'precies de landelijke lijn' : `${decimaal(Math.abs(punten))} punt ${punten > 0 ? 'beter' : 'slechter'} dan de landelijke lijn`)

// --- Vooruitblik: de kaart van een aangekondigde samenvoeging ---
const samenvoeging = computed(() => kansen.value?.samenvoeging ?? null)
const delen = computed(() => {
  const som = (samenvoeging.value?.onderdelen ?? []).reduce((a, o) => a + o.stemmen, 0)
  return (samenvoeging.value?.onderdelen ?? []).map((o) => ({
    ...o, kleur: winkel.partijen.get(o.id)?.kleur ?? '#888888', kort: winkel.partijen.get(o.id)?.kort ?? o.naam, deel: som ? o.stemmen / som : null,
  }))
})
const delenSom = computed(() => delen.value.reduce((a, o) => a + o.stemmen, 0))
const delenTekst = computed(() => opsomming(delen.value.map((o) => o.naam)))
/** Elke kiezer van de onderdelen stemt op de gezamenlijke lijst: de bovengrens. */
const volledig = computed(() => samenvoeging.value?.scenarios.find((s) => s.behoud === 1) ?? null)
const scenarios = computed(() => (samenvoeging.value?.scenarios ?? []).map((s) => ({
  ...s, procent: `${Math.round(s.behoud * 100)}%`,
  verschil: samenvoeging.value!.zetels_apart === null ? null : s.zetels - samenvoeging.value!.zetels_apart,
})))
/** Landelijk en hier: hoeveel keer het aandeel van de losse partijen de gezamenlijke lijst haalde. */
const behoud = computed(() => {
  const b = samenvoeging.value?.landelijk_behoud
  return b && Number.isFinite(b.hier) && Number.isFinite(b.landelijk) ? b : null
})
const keer = (n: number) => n.toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const simulator = computed(() => (kansen.value && delen.value.length >= 2
  ? { name: 'zetels', params: { gemeente: props.gemeente }, query: { v: kansen.value.verkiezingen.nu, samen: delen.value.map((o) => o.id).join(',') } }
  : null))
/** Wat elk onderdeel in een buurt aan de optelsom bijdraagt, naast zijn deel in de hele gemeente. */
const bijdragenVan = (b: Kansbuurt) => (b.bijdragen ?? []).map((bijdrage) => {
  const onderdeel = delen.value.find((o) => o.id === bijdrage.id)
  return {
    id: bijdrage.id, stemmen: bijdrage.stemmen, naam: onderdeel?.naam ?? winkel.partijen.get(bijdrage.id)?.naam ?? bijdrage.id,
    kleur: onderdeel?.kleur ?? '#888888', hier: b.stemmen ? bijdrage.stemmen / b.stemmen : null, gemeente: onderdeel?.deel ?? null,
  }
})
</script>

<template>
  <PartijKop titel="Kansenkaart" :partij="partij" :fout="fout" :bezig="bezig">
    Waar valt er voor de partij iets te halen, buurt voor buurt. Een hulpmiddel om inzet te verdelen, geen voorspelling.
  </PartijKop>

  <template v-if="kansen && winkel.manifest">
    <div class="rooster kern">
      <Kerncijfer
        :label="naam(kansen.verkiezingen.nu)" :waarde="getal(kansen.gemeentecijfers.stemmen)"
        :toelichting="`stemmen · ${procent(kansen.gemeentecijfers.aandeel)} van de geldige stemmen${samenvoeging ? ` · ${delenTekst} opgeteld` : ''}`"
      />
      <!-- Bij een vooruitblik horen de marges bij de zetels als één lijst, niet bij de zetels van nu: elk getal krijgt daarom zijn eigen tegel. -->
      <template v-if="samenvoeging">
        <Kerncijfer
          v-if="kansen.gemeentecijfers.zetels" label="Zetels nu, apart" :waarde="`${samenvoeging.zetels_apart ?? '–'} van ${kansen.gemeentecijfers.zetels.raad}`"
          :toelichting="delen.map((o) => `${o.naam} ${o.zetels ?? '–'}`).join(' + ')"
        />
        <Kerncijfer
          v-if="volledig && kansen.gemeentecijfers.zetels" label="Als één lijst" :waarde="`${volledig.zetels} van ${kansen.gemeentecijfers.zetels.raad}`"
          :toelichting="`als elke kiezer meegaat; de laatste zetel heeft dan ${getal(volledig.marge_laatste_zetel)} stemmen speling`"
        />
      </template>
      <Kerncijfer
        v-else-if="kansen.gemeentecijfers.zetels" label="Zetels" :waarde="`${kansen.gemeentecijfers.zetels.aantal ?? '–'} van ${kansen.gemeentecijfers.zetels.raad}`"
        :toelichting="`laatste zetel had ${getal(kansen.gemeentecijfers.zetels.marge_laatste_zetel)} stemmen speling`"
      />
      <Kerncijfer
        v-if="kansen.gemeentecijfers.zetels && !samenvoeging" label="Tot een zetel erbij" :waarde="getal(kansen.gemeentecijfers.zetels.tot_volgende_zetel)"
        toelichting="extra stemmen, als de rest gelijk blijft"
      />
      <Kerncijfer label="In te halen" :waarde="getal(kansen.totaal.potentieel)" :toelichting="`stemmen: ${getal(kansen.totaal.winbaar)} winnen, ${getal(kansen.totaal.mobiliseerbaar)} mobiliseren`" />
    </div>

    <section v-if="samenvoeging" class="card" style="margin-top: 16px" aria-labelledby="vooruitblik-kop">
      <h2 id="vooruitblik-kop">Vooruitblik: samen op één lijst</h2>
      <p class="toelichting">
        {{ delenTekst }} deden bij {{ naam(kansen.verkiezingen.nu) }} nog apart mee. Deze kaart telt hun stemmen op, alsof ze toen al één lijst waren.
        <template v-if="volledig && samenvoeging.zetels_apart !== null">
          Apart haalden ze samen {{ zetelTekst(samenvoeging.zetels_apart) }}.
          Met dezelfde stemmen op één lijst waren het er {{ volledig.zetels === samenvoeging.zetels_apart ? 'evenveel' : volledig.zetels }} geweest.
        </template>
      </p>
      <div class="melding info" role="note">{{ samenvoeging.toelichting }}</div>

      <div class="rooster vooruit">
        <div>
          <h3>Nu apart</h3>
          <div class="tabel-wrap">
            <table class="tabel">
              <thead><tr><th>Partij</th><th class="getal">Stemmen</th><th class="getal">Deel van de optelsom</th><th class="getal">Zetels</th></tr></thead>
              <tbody>
                <tr v-for="o in delen" :key="o.id">
                  <td><span class="naamcel"><span class="stip" :style="{ background: o.kleur }"></span>{{ o.naam }}</span></td>
                  <td class="getal">{{ getal(o.stemmen) }}</td>
                  <td class="getal">{{ procent(o.deel) }}</td>
                  <td class="getal">{{ o.zetels ?? '–' }}</td>
                </tr>
              </tbody>
              <tfoot>
                <tr><td>Opgeteld</td><td class="getal">{{ getal(delenSom) }}</td><td class="getal">{{ procent(delenSom ? 1 : null) }}</td><td class="getal">{{ samenvoeging.zetels_apart ?? '–' }}</td></tr>
              </tfoot>
            </table>
          </div>
        </div>
        <div>
          <h3>Als één lijst, bij meer of minder behoud</h3>
          <div v-if="scenarios.length" class="tabel-wrap">
            <table class="tabel smal">
              <thead>
                <tr>
                  <th class="getal">Behoud</th><th class="getal">Stemmen</th><th class="getal">Zetels</th><th class="getal">T.o.v. apart</th>
                  <th class="getal">Stemmen tot de volgende zetel</th><th class="getal">Marge op de laatste zetel</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="s in scenarios" :key="s.behoud">
                  <td class="getal">{{ s.procent }}</td>
                  <td class="getal">{{ getal(s.stemmen) }}</td>
                  <td class="getal"><strong>{{ s.zetels }}</strong></td>
                  <td class="getal" :class="s.verschil === null || s.verschil === 0 ? 'gedempt' : s.verschil > 0 ? 'plus' : 'min'">{{ s.verschil === null ? '–' : metTeken(s.verschil) }}</td>
                  <td class="getal">{{ getal(s.tot_volgende_zetel) }}</td>
                  <td class="getal">{{ getal(s.marge_laatste_zetel) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="toelichting">Van deze raadsverkiezing is geen zetelverdeling bekend; daarom zijn er geen scenario's door te rekenen.</p>
        </div>
      </div>
      <p class="toelichting" style="margin-top: 10px">
        Behoud is het deel van de opgetelde stemmen dat de gezamenlijke lijst vasthoudt. 'Stemmen tot de volgende zetel' en 'Marge op de laatste zetel'
        gelden voor de gezamenlijke lijst in dat scenario, als de andere lijsten gelijk blijven.
        <template v-if="simulator">
          Zelf verder rekenen kan in de openbare <RouterLink :to="simulator">zetelsimulator</RouterLink>.
        </template>
      </p>
      <div v-if="behoud" class="melding info behoud" role="note">
        <p>
          Bij de landelijke samenvoeging ({{ naam(behoud.van) }} → {{ naam(behoud.naar) }}) haalde de gezamenlijke lijst landelijk
          <strong>{{ keer(behoud.landelijk) }} keer</strong> het aandeel van de losse partijen; in {{ winkel.manifest.naam }} <strong>{{ keer(behoud.hier) }} keer</strong>.
        </p>
        <p>
          <template v-if="behoud.landelijk > 1 || behoud.hier > 1">Meer dan 1 betekent dat de gezamenlijke lijst kiezers bij won. </template>Het is een aanwijzing bij de scenario's hierboven, geen maat ervoor: het gaat om Kamerverkiezingen, waar andere mensen komen stemmen en de
          landelijke campagne de doorslag geeft. Bij de raad spelen lokale lijsten en eigen kandidaten mee, en wie een losse partij om haar raadsleden koos, gaat niet vanzelf mee.
        </p>
      </div>
    </section>

    <div class="melding info" role="note">
      'In te halen' is wat de partij erbij had als elke achterblijvende buurt het zo goed deed als de partij gemiddeld in {{ winkel.manifest.naam }} doet.
      Het is een maat om buurten te vergelijken, geen belofte: of die stemmen er komen hangt af van de campagne, de andere partijen en de opkomst.
    </div>

    <div class="rooster twee">
      <section class="card">
        <div class="filterrij geen-druk" style="margin-top: 0">
          <div class="veld">
            <label for="kanslaag">Kleur de kaart op</label>
            <select id="kanslaag" v-model="laag">
              <option value="typering">Soort buurt</option>
              <option value="potentieel">Stemmen in te halen</option>
            </select>
          </div>
        </div>
        <div style="margin-top: 12px">
          <Kaart v-if="gebieden.length" :gebieden="gebieden" :vulling="vulling" :punten="punten" :gekozen="detail?.code ?? null" @kies="gekozen = $event" />
        </div>
        <div class="legenda">
          <template v-if="laag === 'typering'">
            <span v-for="r in aantalPer" :key="r.typering" class="item"><span class="stip" :style="{ background: typekleur[r.typering] }"></span>{{ r.typering }} ({{ r.aantal }})</span>
          </template>
          <template v-else-if="schaal">
            <span class="item gedempt">Stemmen in te halen:</span>
            <span v-for="k in schaal.klassen" :key="k.van" class="item"><span class="stip" :style="{ background: k.kleur }"></span>{{ Math.round(k.van) }}–{{ Math.round(k.tot) }}</span>
          </template>
          <span class="item"><span class="stip gestippeld"></span>stemt vermoedelijk in de buurt ernaast</span>
        </div>
      </section>

      <section v-if="detail" class="card">
        <h2>{{ detail.naam }}</h2>
        <p class="toelichting">
          <span class="badge"><span class="stip" :style="{ background: typekleur[detail.typering] }"></span>{{ detail.typering }}</span>
          {{ kansen.typeringen[detail.typering] }}
        </p>
        <p class="toelichting" style="margin-top: 8px">
          {{ getal(detail.stemmen) }} van {{ getal(detail.geldig) }} geldige stemmen ({{ procent(detail.aandeel) }}) in {{ detail.stembureaus.join(', ') }}.
          <span v-if="detail.bedient.length">Hier stemmen vermoedelijk ook de bewoners van {{ bedientNamen(detail).join(', ') }}.</span>
        </p>
        <div v-if="detail.bijdragen?.length" class="tabel-wrap">
          <table class="tabel smal">
            <thead><tr><th>Waar de stemmen vandaan komen</th><th class="getal">Stemmen hier</th><th class="getal">Deel hier</th><th class="getal">Deel in de gemeente</th></tr></thead>
            <tbody>
              <tr v-for="o in bijdragenVan(detail)" :key="o.id">
                <td><span class="naamcel"><span class="stip" :style="{ background: o.kleur }"></span>{{ o.naam }}</span></td>
                <td class="getal">{{ getal(o.stemmen) }}</td>
                <td class="getal">{{ procent(o.hier) }}</td>
                <td class="getal gedempt">{{ procent(o.gemeente) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <dl class="onderdelen">
          <dt>Achterstand <strong>{{ getal(detail.onderdelen.achterstand.stemmen) }}</strong></dt>
          <dd>
            {{ procent(detail.aandeel) }} hier tegen {{ procent(kansen.gemeentecijfers.maatstaf) }} gemiddeld
            ({{ verschil(detail.onderdelen.achterstand.punten) }} procentpunt).
          </dd>
          <template v-if="detail.onderdelen.gat">
            <dt>Landelijk wel, lokaal niet <strong>{{ getal(detail.onderdelen.gat.stemmen) }}</strong></dt>
            <dd>
              {{ gezamenlijk ? `Bij ${eigenLandelijk}` : 'Bij landelijke verkiezingen' }} haalt de partij hier {{ procent(detail.onderdelen.gat.landelijk) }}. Zet ze dat om zoals elders in de gemeente,
              dan is dat {{ procent(detail.onderdelen.gat.verwacht) }} bij de raad; het is {{ procent(detail.aandeel) }}.
              <span v-if="detail.onderdelen.gat.pool">Ongeveer {{ getal(detail.onderdelen.gat.pool) }} kiezers stemmen hier landelijk wel en lokaal niet op de partij.</span>
              <!-- Niet elke landelijke verkiezing is in elke buurt te vergelijken; zonder deze zin beweert de tekst erboven meer dan er is gerekend. -->
              <span v-if="detail.onderdelen.gat.verkiezingen < aantalLandelijk">
                In deze buurt rust dat op {{ detail.onderdelen.gat.verkiezingen }} van de {{ aantalLandelijk }} verkiezingen<template
                  v-if="detail.kanttekeningen.length">; welke hier afviel en waarom, staat bij de kanttekeningen hieronder</template>.
              </span>
            </dd>
          </template>
          <template v-else-if="gezamenlijk || aantalLandelijk">
            <dt>Landelijk wel, lokaal niet <span class="badge">niet te vergelijken</span></dt>
            <dd v-if="aantalLandelijk">
              In deze buurt is de uitslag bij {{ eigenLandelijk }} niet met de raadsverkiezing te vergelijken<template
                v-if="detail.kanttekeningen.length">; waarom, staat bij de kanttekeningen hieronder</template>.
            </dd>
          </template>
          <template v-if="gezamenlijk">
            <dd class="gezamenlijk">
              Bij {{ gezamenlijk.tekst }} stond de partij op de gezamenlijke lijst {{ gezamenlijk.naam }}. Die stemmen zijn niet van één partij
              en tellen hier daarom niet mee<template v-if="detail.onderdelen.gat">: de vergelijking rust alleen op {{ eigenLandelijk }}</template>.
              <template v-if="gezamenlijk.kaart">
                Op
                <RouterLink v-if="gezamenlijk.mag" :to="{ name: 'kansen', params: { gemeente, partij: gezamenlijk.partij } }">de gezamenlijke kaart van {{ gezamenlijk.naam }}</RouterLink>
                <template v-else>de gezamenlijke kaart van {{ gezamenlijk.naam }}</template>
                klopt de vergelijking met landelijk wel.
              </template>
            </dd>
          </template>
          <template v-if="detail.onderdelen.mobilisatie">
            <dt>
              <span>Thuisblijvers <span v-if="detail.onderdelen.mobilisatie.aanhang_geschat" class="badge">aanhang geschat</span></span>
              <strong>{{ getal(detail.onderdelen.mobilisatie.stemmen) }}</strong>
            </dt>
            <dd>
              {{ getal(detail.onderdelen.mobilisatie.thuisblijvers) }} stemmen minder dan bij {{ naam(kansen.verkiezingen.kamer) }}
              ({{ procent(detail.onderdelen.mobilisatie.uitval) }}; in de gemeente {{ procent(kansen.gemeentecijfers.uitval) }}).
              <template v-if="detail.onderdelen.mobilisatie.aanhang_geschat">
                De aanhang van de partij onder hen ({{ procent(detail.onderdelen.mobilisatie.aanhang) }}) is geschat uit
                {{ gezamenlijk ? `de gezamenlijke lijst ${gezamenlijk.naam}` : 'een gezamenlijke lijst' }}; hoe, staat bij de kanttekeningen hieronder.
                Dat zijn ongeveer {{ getal(detail.onderdelen.mobilisatie.pool) }} kiezers van de partij.
              </template>
              <template v-else>Stemmen zij zoals de buurt, dan zijn dat ongeveer {{ getal(detail.onderdelen.mobilisatie.pool) }} kiezers van de partij.</template>
            </dd>
            <dd v-if="scenarioVan(detail, 'gemiddelde') || scenarioVan(detail, 'helft')" class="scenarios">
              <ul>
                <li v-if="scenarioVan(detail, 'gemiddelde')">
                  Als de buurt bij de raad niet vaker thuisblijft dan de gemeente (uitval {{ procent(kansen.gemeentecijfers.uitval) }} in plaats van {{ procent(detail.onderdelen.mobilisatie.uitval) }}): <strong>{{ getal(scenarioVan(detail, 'gemiddelde')!.stemmen) }} stemmen</strong>.
                  <template v-if="scenarioVan(detail, 'gemiddelde')!.stemmen === 0 && detail.onderdelen.mobilisatie.uitval <= (kansen.gemeentecijfers.uitval ?? 0)">De buurt blijft al minder thuis dan de gemeente.</template>
                  <template v-else>Aanname: wie hier vaker thuisbleef dan gemiddeld, komt terug en stemt zoals de {{ detail.onderdelen.mobilisatie.aanhang_geschat ? 'geschatte ' : '' }}aanhang in de buurt ({{ procent(detail.onderdelen.mobilisatie.aanhang) }}).</template>
                </li>
                <li v-if="scenarioVan(detail, 'helft')">
                  Als de helft van de thuisblijvers t.o.v. {{ naam(kansen.verkiezingen.kamer) }} terugkomt: <strong>{{ getal(scenarioVan(detail, 'helft')!.stemmen) }} stemmen</strong>.
                  Aanname: {{ getal(Math.round(detail.onderdelen.mobilisatie.thuisblijvers / 2)) }} kiezers komen terug en stemmen zoals de {{ detail.onderdelen.mobilisatie.aanhang_geschat ? 'geschatte ' : '' }}aanhang in de buurt ({{ procent(detail.onderdelen.mobilisatie.aanhang) }}).
                </li>
              </ul>
            </dd>
          </template>
          <template v-if="detail.onderdelen.trend">
            <dt>Trend</dt>
            <dd>
              {{ verschil(detail.onderdelen.trend.punten) }} procentpunt sinds {{ naam(kansen.verkiezingen.vorige) }};
              in de gemeente {{ verschil(kansen.gemeentecijfers.trend) }}.
            </dd>
          </template>
          <template v-if="bewegingVan(detail)">
            <dt>Tegen de landelijke lijn <span class="badge">duiding, telt niet mee</span></dt>
            <dd>
              Landelijk{{ landelijkHeelNL ? ' (heel Nederland, met haar onderdelen opgeteld)' : '' }} ging de partij
              {{ omhoog(bewegingVan(detail)!.landelijk) }} sinds {{ naam(kansen.verkiezingen.vorige) }};
              met die beweging was hier {{ procent(bewegingVan(detail)!.verwacht) }} verwacht, het werd {{ procent(detail.aandeel) }}:
              {{ tegenLijn(bewegingVan(detail)!.afwijking) }}.
              <!-- Niet 'de hele gemeente': de pijplijn rekent dit, net als de trend van de gemeente, alleen over de buurten die beide keren meetelden. -->
              <template v-if="bewegingGemeente">
                In de buurten samen: {{ tegenLijn(bewegingGemeente.afwijking) }}; daarin tellen alleen de gewone stembureaus mee, in de buurten die bij beide verkiezingen een stembureau hadden.
              </template>
              Dit zegt hoe de buurt zich verhield tot de landelijke stemming, en telt niet mee in wat er in te halen is.
            </dd>
          </template>
          <template v-if="detail.onderdelen.beweeglijkheid !== null">
            <dt>Beweeglijkheid</dt>
            <dd>
              {{ procent(detail.onderdelen.beweeglijkheid) }} van de stemmen wisselde hier van partij sinds {{ naam(kansen.verkiezingen.vorige) }};
              in de gemeente {{ procent(kansen.gemeentecijfers.beweeglijkheid) }}.
            </dd>
          </template>
        </dl>
        <p class="toelichting" style="margin-top: 10px">
          Het vetgedrukte getal is telkens het aantal stemmen dat de buurt achterloopt op het gemeentegemiddelde van de partij.
          Zekerheid: <strong>{{ zekerheidTekst[detail.zekerheid] }}</strong>.
        </p>
        <ul v-if="detail.kanttekeningen.length" class="kanttekeningen">
          <li v-for="(k, i) in detail.kanttekeningen" :key="i">{{ k }}</li>
        </ul>
      </section>
    </div>

    <section class="card" style="margin-top: 16px">
      <h2>Alle buurten met een stembureau</h2>
      <p class="toelichting">Gesorteerd op wat er in te halen is. Klik op een rij voor de opbouw.</p>
      <div class="tabel-wrap">
        <table class="tabel">
          <thead>
            <tr>
              <th>Buurt</th><th>Soort buurt</th><th class="getal">Aandeel</th><th class="getal">T.o.v. gemiddeld</th>
              <th class="getal">Winnen</th><th class="getal">Mobiliseren</th><th class="getal">In te halen</th><th class="getal">Trend</th><th>Zekerheid</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="b in kansen.buurten" :key="b.code" class="klikbaar" :class="{ gekozen: detail?.code === b.code }" tabindex="0" @click="gekozen = b.code" @keydown.enter="gekozen = b.code">
              <td>{{ b.naam }}<div v-if="b.bedient.length" class="gedempt klein">en {{ bedientNamen(b).join(', ') }}</div></td>
              <td><span class="naamcel soort"><span class="stip" :style="{ background: typekleur[b.typering] }"></span>{{ b.typering }}</span></td>
              <td class="getal">{{ procent(b.aandeel) }}</td>
              <td class="getal">{{ verschil(b.onderdelen.achterstand.punten) }}</td>
              <td class="getal">{{ getal(b.winbaar) }}</td>
              <td class="getal">{{ getal(b.mobiliseerbaar) }}<span v-if="b.onderdelen.mobilisatie?.aanhang_geschat" title="aanhang onder thuisblijvers geschat">*</span></td>
              <td class="getal"><strong>{{ getal(b.potentieel) }}</strong></td>
              <td class="getal">{{ b.onderdelen.trend ? verschil(b.onderdelen.trend.punten) : '–' }}</td>
              <td>{{ zekerheidTekst[b.zekerheid] }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="ietsGeschat" class="toelichting">
        * De aanhang onder thuisblijvers is hier geschat, omdat de partij bij {{ naam(kansen.verkiezingen.kamer) }} op een gezamenlijke lijst stond. De opbouw van de buurt zegt hoe.
      </p>

      <details class="uitklap">
        <summary>Zo is dit berekend</summary>
        <div class="uitleg">
          <p>
            De maatstaf is het aandeel van de partij in alle gewone stembureaus samen bij {{ naam(kansen.verkiezingen.nu) }}:
            {{ procent(kansen.gemeentecijfers.maatstaf) }}. Stations en bijzondere stembureaus tellen niet mee, omdat hun kiezers uit de hele gemeente komen.
          </p>
          <p><strong>Winnen</strong> is het grootste van twee getallen: de achterstand op die maatstaf<span v-if="kansen.verkiezingen.landelijk.length">, en wat de partij
            zou halen als ze haar landelijke aanhang in de buurt ({{ kansen.verkiezingen.landelijk.map(naam).join(', ') }}) net zo goed omzette in raadsstemmen als gemiddeld in de gemeente</span>.
            De twee overlappen en worden daarom niet opgeteld.
            <template v-if="kansen.verkiezingen.landelijk.length">De vergelijking met landelijk gebeurt per verkiezing, over de buurten die toen en nu evenveel stembureaus hadden;
              waar dat niet zo was, telt die verkiezing voor de buurt niet mee en staat dat erbij. Ook de trend en de opkomst van de gemeente gaan over dezelfde buurten in beide verkiezingen.</template></p>
          <p v-if="gezamenlijk">
            Bij {{ gezamenlijk.tekst }} stond de partij op de gezamenlijke lijst {{ gezamenlijk.naam }}. Die verkiezingen tellen niet mee als landelijke aanhang:
            de stemmen op zo'n lijst zijn niet aan één partij toe te wijzen, en wie ze toch meetelt, telt dezelfde kiezers bij elke partij van de lijst opnieuw.
          </p>
          <p v-if="kansen.verkiezingen.kamer"><strong>Mobiliseren</strong> telt de kiezers die bij {{ naam(kansen.verkiezingen.kamer) }} wel en bij de raad niet kwamen, voor zover de buurt
            daarin slechter scoort dan de gemeente, maal de aanhang van de partij in die buurt. De aanname is dat thuisblijvers stemmen zoals hun buurt.
            <template v-if="heeftScenarios">Bij elke buurt met een onderdeel Thuisblijvers staan twee scenario's: de buurt blijft bij de raad niet vaker thuis dan de gemeente (alleen dat getal telt mee in wat er in te halen is), of de helft van al haar thuisblijvers komt terug.</template>
            <template v-if="ietsGeschat">Stond de partij bij die Kamerverkiezing op een gezamenlijke lijst, dan is haar aanhang het aandeel van die lijst in de buurt,
              verdeeld naar de stemmen van de partijen bij de raadsverkiezing daar. Dat is een schatting; er staat 'aanhang geschat' bij.</template></p>
          <p v-if="samenvoeging">
            Dit is een <strong>vooruitblik</strong>: alle cijfers op deze kaart zijn de optelsom van {{ delenTekst }} bij {{ naam(kansen.verkiezingen.nu) }}.
            In een behoudscenario vervangt één lijst de lijsten van de onderdelen, met dat deel van hun opgetelde stemmen. De andere lijsten houden hun stemmen,
            en wat verloren gaat, gaat naar niemand. De zetels volgen uit de rekenregels van de Kieswet, zoals op de pagina Zetels; met het aantal kandidaten
            op een lijst en met loting is niet gerekend.
          </p>
          <p v-if="heeftBeweging || bewegingGemeente">
            <strong>Tegen de landelijke lijn</strong> zet de verschuiving in de buurt sinds {{ naam(kansen.verkiezingen.vorige) }} naast die van de partij landelijk
            tussen dezelfde raadsverkiezingen{{ landelijkHeelNL ? ', hier over heel Nederland met de partijen waaruit ze ontstond opgeteld' : ', in de gemeenten waar ze op het stembiljet stond' }}.
            Verwacht is het aandeel toen in de buurt maal de landelijke groeifactor; de afwijking is het aandeel nu min dat verwachte aandeel. Het is duiding:
            het telt niet mee in winnen, mobiliseren of de soort buurt.
          </p>
          <p v-if="behoud">
            Het <strong>behoud bij de landelijke samenvoeging</strong> is het aandeel van de gezamenlijke lijst bij {{ naam(behoud.naar) }} gedeeld door de optelsom van
            de losse partijen bij {{ naam(behoud.van) }}, in deze gemeente en in heel Nederland.
          </p>
          <p>
            Een buurt heet <strong>sterk</strong> vanaf {{ Math.round((kansen.regels.sterk_vanaf - 1) * 100) }}% boven de maatstaf. Er valt 'iets te halen' vanaf {{ kansen.regels.drempel_stemmen }} stemmen
            (één procent van de eigen stemmen); in een sterke buurt vanaf het dubbele. Onder {{ kansen.regels.weinig_stemmen }} geldige stemmen is de zekerheid laag.
          </p>
          <p>
            Een stembureau trekt ook kiezers van buiten de buurt: je mag overal in de gemeente stemmen. Alle cijfers zeggen dus iets over wie dáár stemde.
          </p>
        </div>
      </details>
    </section>

    <BronVermelding :bronnen="['kiesraad', 'cbs-kaart']" extra="Berekening: pijplijn/kansen.py." />
  </template>
</template>

<style scoped>
.kern { grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
.legenda { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 12px; font-size: 12.5px; }
.item { display: inline-flex; align-items: center; gap: 6px; }
.stip.gestippeld { background: transparent; border: 1px dashed var(--border-sterk); }
.onderdelen { margin: 14px 0 0; display: grid; gap: 2px; }
.onderdelen dt { display: flex; justify-content: space-between; gap: 12px; font-weight: 600; margin-top: 10px; border-top: 1px solid var(--border); padding-top: 8px; }
.onderdelen dd { margin: 0; color: var(--text-muted); font-size: 13px; }
.onderdelen dt .badge { margin-left: 4px; font-weight: 600; }
/* De verwijzing naar de gezamenlijke kaart hoort bij het onderdeel erboven, maar is geen cijfer van deze buurt. */
.onderdelen dd.scenarios ul { margin: 6px 0 0; padding-left: 18px; display: grid; gap: 4px; }
.onderdelen dd.scenarios strong { color: var(--text); }
.onderdelen dd.gezamenlijk { margin-top: 4px; padding-left: 10px; border-left: 2px solid var(--border-sterk); }
h3 { font-size: 13px; font-weight: 650; }
.vooruit { grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); margin-top: 14px; }
@media (max-width: 900px) { .vooruit { grid-template-columns: minmax(0, 1fr); } }
tfoot td { border-top: 2px solid var(--border-sterk); font-weight: 600; }
/* Lange kolomkoppen in een smalle kaart: liever twee regels dan een tabel die opzij schuift. */
.tabel.smal th { white-space: normal; vertical-align: bottom; }
.kanttekeningen { margin: 8px 0 0; padding-left: 18px; color: var(--text-muted); font-size: 13px; }
.klikbaar { cursor: pointer; }
.klikbaar.gekozen td { background: var(--surface2); }
.klein { font-size: 12px; }
.soort { white-space: nowrap; }
.uitleg { display: grid; gap: 8px; margin-top: 8px; color: var(--text-muted); font-size: 13px; max-width: 80ch; }
.badge .stip { width: 8px; height: 8px; }
.behoud { margin-top: 12px; display: grid; gap: 6px; }
.behoud p { margin: 0; }
</style>
