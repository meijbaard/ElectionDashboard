<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import BronVermelding from '../components/BronVermelding.vue'
import Kaart, { type Kaartpunt, type Vulling } from '../components/Kaart.vue'
import Kerncijfer from '../components/Kerncijfer.vue'
import PartijKop from '../components/PartijKop.vue'
import { laadGebieden, laadKansen } from '../lib/data.ts'
import { grootteschaal } from '../lib/kleur.ts'
import { getal, procent, verschil } from '../lib/opmaak.ts'
import { usePartijdata } from '../lib/partijdata.ts'
import type { GebiedFeature, Kansbuurt, Typering } from '../lib/soorten.ts'
import { useGemeente } from '../stores/gemeente.ts'
import { token, useThema } from '../stores/thema.ts'

const props = defineProps<{ gemeente: string; partij: string }>()
const winkel = useGemeente()
const thema = useThema()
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
</script>

<template>
  <PartijKop titel="Kansenkaart" :partij="partij" :fout="fout" :bezig="bezig">
    Waar valt er voor de partij iets te halen, buurt voor buurt. Een hulpmiddel om inzet te verdelen, geen voorspelling.
  </PartijKop>

  <template v-if="kansen && winkel.manifest">
    <div class="rooster kern">
      <Kerncijfer :label="naam(kansen.verkiezingen.nu)" :waarde="getal(kansen.gemeentecijfers.stemmen)" :toelichting="`stemmen · ${procent(kansen.gemeentecijfers.aandeel)} van de geldige stemmen`" />
      <Kerncijfer
        v-if="kansen.gemeentecijfers.zetels" label="Zetels" :waarde="`${kansen.gemeentecijfers.zetels.aantal ?? '–'} van ${kansen.gemeentecijfers.zetels.raad}`"
        :toelichting="`laatste zetel had ${getal(kansen.gemeentecijfers.zetels.marge_laatste_zetel)} stemmen speling`"
      />
      <Kerncijfer
        v-if="kansen.gemeentecijfers.zetels" label="Tot een zetel erbij" :waarde="getal(kansen.gemeentecijfers.zetels.tot_volgende_zetel)"
        toelichting="extra stemmen, als de rest gelijk blijft"
      />
      <Kerncijfer label="In te halen" :waarde="getal(kansen.totaal.potentieel)" :toelichting="`stemmen: ${getal(kansen.totaal.winbaar)} winnen, ${getal(kansen.totaal.mobiliseerbaar)} mobiliseren`" />
    </div>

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

        <dl class="onderdelen">
          <dt>Achterstand <strong>{{ getal(detail.onderdelen.achterstand.stemmen) }}</strong></dt>
          <dd>
            {{ procent(detail.aandeel) }} hier tegen {{ procent(kansen.gemeentecijfers.maatstaf) }} gemiddeld
            ({{ verschil(detail.onderdelen.achterstand.punten) }} procentpunt).
          </dd>
          <template v-if="detail.onderdelen.gat">
            <dt>Landelijk wel, lokaal niet <strong>{{ getal(detail.onderdelen.gat.stemmen) }}</strong></dt>
            <dd>
              Bij landelijke verkiezingen haalt de partij hier {{ procent(detail.onderdelen.gat.landelijk) }}. Zet ze dat om zoals elders in de gemeente,
              dan is dat {{ procent(detail.onderdelen.gat.verwacht) }} bij de raad; het is {{ procent(detail.aandeel) }}.
              <span v-if="detail.onderdelen.gat.pool">Ongeveer {{ getal(detail.onderdelen.gat.pool) }} kiezers stemmen hier landelijk wel en lokaal niet op de partij.</span>
            </dd>
          </template>
          <template v-if="detail.onderdelen.mobilisatie">
            <dt>Thuisblijvers <strong>{{ getal(detail.onderdelen.mobilisatie.stemmen) }}</strong></dt>
            <dd>
              {{ getal(detail.onderdelen.mobilisatie.thuisblijvers) }} stemmen minder dan bij {{ naam(kansen.verkiezingen.kamer) }}
              ({{ procent(detail.onderdelen.mobilisatie.uitval) }}; in de gemeente {{ procent(kansen.gemeentecijfers.uitval) }}).
              Stemmen zij zoals de buurt, dan zijn dat ongeveer {{ getal(detail.onderdelen.mobilisatie.pool) }} kiezers van de partij.
            </dd>
          </template>
          <template v-if="detail.onderdelen.trend">
            <dt>Trend</dt>
            <dd>
              {{ verschil(detail.onderdelen.trend.punten) }} procentpunt sinds {{ naam(kansen.verkiezingen.vorige) }};
              in de gemeente {{ verschil(kansen.gemeentecijfers.trend) }}.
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
              <td class="getal">{{ getal(b.mobiliseerbaar) }}</td>
              <td class="getal"><strong>{{ getal(b.potentieel) }}</strong></td>
              <td class="getal">{{ b.onderdelen.trend ? verschil(b.onderdelen.trend.punten) : '–' }}</td>
              <td>{{ zekerheidTekst[b.zekerheid] }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <details class="uitklap">
        <summary>Zo is dit berekend</summary>
        <div class="uitleg">
          <p>
            De maatstaf is het aandeel van de partij in alle gewone stembureaus samen bij {{ naam(kansen.verkiezingen.nu) }}:
            {{ procent(kansen.gemeentecijfers.maatstaf) }}. Stations en bijzondere stembureaus tellen niet mee, omdat hun kiezers uit de hele gemeente komen.
          </p>
          <p><strong>Winnen</strong> is het grootste van twee getallen: de achterstand op die maatstaf<span v-if="kansen.verkiezingen.landelijk.length">, en wat de partij
            zou halen als ze haar landelijke aanhang in de buurt ({{ kansen.verkiezingen.landelijk.map(naam).join(', ') }}) net zo goed omzette in raadsstemmen als gemiddeld in de gemeente</span>.
            De twee overlappen en worden daarom niet opgeteld.</p>
          <p v-if="kansen.verkiezingen.kamer"><strong>Mobiliseren</strong> telt de kiezers die bij {{ naam(kansen.verkiezingen.kamer) }} wel en bij de raad niet kwamen, voor zover de buurt
            daarin slechter scoort dan de gemeente, maal de aanhang van de partij in die buurt. De aanname is dat thuisblijvers stemmen zoals hun buurt.</p>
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
.kanttekeningen { margin: 8px 0 0; padding-left: 18px; color: var(--text-muted); font-size: 13px; }
.klikbaar { cursor: pointer; }
.klikbaar.gekozen td { background: var(--surface2); }
.klein { font-size: 12px; }
.soort { white-space: nowrap; }
.uitleg { display: grid; gap: 8px; margin-top: 8px; color: var(--text-muted); font-size: 13px; max-width: 80ch; }
.badge .stip { width: 8px; height: 8px; }
</style>
