<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import BronVermelding from '../components/BronVermelding.vue'
import PartijKop from '../components/PartijKop.vue'
import Spreiding, { type Spreidpunt } from '../components/Spreiding.vue'
import { laadKansen, laadWijkprofiel } from '../lib/data.ts'
import { getal, metEenheid, procent, verschil } from '../lib/opmaak.ts'
import { usePartijdata } from '../lib/partijdata.ts'
import type { Kansbuurt, Wijkprofiel } from '../lib/soorten.ts'
import { useGemeente } from '../stores/gemeente.ts'

const props = defineProps<{ gemeente: string; partij: string }>()
const winkel = useGemeente()
const { gegevens: kansen, fout, bezig } = usePartijdata(() => props.partij, laadKansen)

const profiel = shallowRef<Wijkprofiel | null>(null)
const profielFout = ref(false)
async function laadProfiel() {
  if (!winkel.slug) return
  profielFout.value = false
  try { profiel.value = await laadWijkprofiel(winkel.slug) } catch { profiel.value = null; profielFout.value = true }
}
onMounted(laadProfiel)
watch(() => winkel.slug, laadProfiel)

// Een handvol kenmerken waarmee je een buurt in één regel kunt plaatsen; de rest staat in het profiel eronder.
const KERN = ['leeftijd_65_plus', 'koop', 'opleiding_hoog', 'inkomen', 'eenpersoons']
const kern = computed(() => KERN.map((id) => profiel.value?.indicatoren.find((i) => i.id === id)).filter((i): i is NonNullable<typeof i> => !!i))
const indicatorId = ref('leeftijd_65_plus')
const indicator = computed(() => profiel.value?.indicatoren.find((i) => i.id === indicatorId.value) ?? null)
const groepen = computed(() => (profiel.value?.groepen ?? []).map((g) => ({ ...g, indicatoren: profiel.value!.indicatoren.filter((i) => i.groep === g.id) })))
const gekozen = ref<string | null>(null)
watch(kansen, (k) => { gekozen.value = k?.buurten[0]?.code ?? null })

const waarde = (code: string, id: string) => profiel.value?.gebieden[code]?.[id] ?? null
/** Inwoners van de buurt en van de buurten die er vermoedelijk stemmen, samen. */
const inwoners = (b: Kansbuurt) => [b.code, ...b.bedient].reduce((som, code) => som + (waarde(code, 'inwoners') ?? 0), 0)

const punten = computed<Spreidpunt[]>(() => {
  if (!kansen.value || !indicator.value) return []
  return kansen.value.buurten
    .map((b) => ({ sleutel: b.code, naam: b.naam, x: waarde(b.code, indicator.value!.id), y: Math.round(b.aandeel * 1000) / 10 }))
    .filter((p): p is Spreidpunt => p.x !== null)
})

const detail = computed(() => kansen.value?.buurten.find((b) => b.code === gekozen.value) ?? null)
const kolommen = computed(() => (detail.value ? [detail.value.code, ...detail.value.bedient].map((code) => ({ code, naam: winkel.buurtnaam.get(code) ?? code })) : []))
const verkiezingsnaam = (id: string) => winkel.verkiezingen.find((v) => v.id === id)?.naam ?? id
/** Bij een vooruitblik zijn alle cijfers een optelsom; dat moet op deze pagina net zo zichtbaar zijn als op de kansenkaart. */
const opgeteld = computed(() => {
  const delen = kansen.value?.samenvoeging?.onderdelen ?? []
  return delen.length ? new Intl.ListFormat('nl', { type: 'conjunction' }).format(delen.map((o) => o.naam)) : null
})
const eenheidTekst = (eenheid: string, naam = '') => (['%', 'aantal', 'km', '× € 1.000'].includes(eenheid) || naam.toLowerCase().includes(eenheid.toLowerCase()) ? '' : ` (${eenheid})`)
</script>

<template>
  <PartijKop titel="Wijkduiding" :partij="partij" :fout="fout" :bezig="bezig">
    De kansenkaart naast het wijkprofiel van het CBS: wie woont er in de buurten waar iets te halen valt.
  </PartijKop>

  <template v-if="kansen && winkel.manifest">
    <div v-if="opgeteld" class="melding info" role="note">
      Vooruitblik: {{ opgeteld }} deden bij {{ verkiezingsnaam(kansen.verkiezingen.nu) }} nog apart mee. 'Aandeel' en 'In te halen' zijn hier hun stemmen opgeteld,
      een bovengrens en geen verwachting. De zetels als één lijst staan op de kansenkaart.
    </div>
    <p v-if="profielFout" class="melding" role="alert">Het wijkprofiel van deze gemeente kon niet worden geladen.</p>
    <template v-else-if="profiel">
      <section class="card" style="margin-top: 16px">
        <h2>Buurten naast elkaar</h2>
        <p class="toelichting">
          De kenmerken zijn van de buurt waar het stembureau staat. De inwoners tellen ook de buurten mee die er vermoedelijk stemmen.
          Klik op een rij voor het hele profiel.
        </p>
        <div class="tabel-wrap">
          <table class="tabel">
            <thead>
              <tr>
                <th>Buurt</th><th>Soort buurt</th><th class="getal">In te halen</th><th class="getal">Aandeel</th><th class="getal">Inwoners</th>
                <th v-for="i in kern" :key="i.id" class="getal">{{ i.naam }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="b in kansen.buurten" :key="b.code" class="klikbaar" :class="{ gekozen: gekozen === b.code }" tabindex="0" @click="gekozen = b.code" @keydown.enter="gekozen = b.code">
                <td>{{ b.naam }}</td>
                <td>{{ b.typering }}</td>
                <td class="getal"><strong>{{ getal(b.potentieel) }}</strong></td>
                <td class="getal">{{ procent(b.aandeel) }}</td>
                <td class="getal">{{ getal(inwoners(b)) }}</td>
                <td v-for="i in kern" :key="i.id" class="getal">{{ metEenheid(waarde(b.code, i.id), i.eenheid) }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td>{{ winkel.manifest.naam }}</td><td></td><td class="getal">{{ getal(kansen.totaal.potentieel) }}</td><td class="getal">{{ procent(kansen.gemeentecijfers.maatstaf) }}</td>
                <td class="getal">{{ getal(waarde(winkel.manifest.code, 'inwoners')) }}</td>
                <td v-for="i in kern" :key="i.id" class="getal">{{ metEenheid(waarde(winkel.manifest.code, i.id), i.eenheid) }}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <div class="rooster gelijk">
        <section class="card">
          <h2>Kenmerk tegen aandeel</h2>
          <p class="toelichting">
            Elke stip is een buurt met een stembureau. Een samenhang tussen buurten zegt iets over buurten, niet over hoe een bewoner stemt.
          </p>
          <div class="filterrij geen-druk" style="margin-top: 10px">
            <div class="veld">
              <label for="duidkenmerk">Kenmerk</label>
              <select id="duidkenmerk" v-model="indicatorId">
                <optgroup v-for="g in groepen" :key="g.id" :label="g.naam">
                  <option v-for="i in g.indicatoren" :key="i.id" :value="i.id">{{ i.naam }}</option>
                </optgroup>
              </select>
            </div>
          </div>
          <Spreiding
            v-if="indicator && punten.length >= 4" :punten="punten"
            :x-titel="`${indicator.naam}${eenheidTekst(indicator.eenheid, indicator.naam) || (indicator.eenheid === '%' ? ' (%)' : '')}`"
            :y-titel="`Aandeel ${kansen.partij.naam} (%)`"
            :beschrijving="`Spreidingsgrafiek van ${indicator.naam} tegen het aandeel van ${kansen.partij.naam} per buurt`"
          />
          <p v-else class="gedempt" style="margin-top: 12px">Te weinig buurten ({{ punten.length }}) voor een grafiek.</p>
          <div v-if="indicator" class="tabel-wrap">
            <table class="tabel">
              <thead><tr><th>Buurt</th><th class="getal">{{ indicator.naam }}</th><th class="getal">Aandeel</th></tr></thead>
              <tbody>
                <tr v-for="p in [...punten].sort((a, b) => a.x - b.x)" :key="p.sleutel">
                  <td>{{ p.naam }}</td><td class="getal">{{ metEenheid(p.x, indicator.eenheid) }}</td><td class="getal">{{ procent(p.y / 100) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section v-if="detail" class="card">
          <h2>{{ detail.naam }}</h2>
          <p class="toelichting">
            {{ detail.typering }} · {{ getal(detail.potentieel) }} stemmen in te halen · {{ procent(detail.aandeel) }}
            ({{ verschil(detail.onderdelen.achterstand.punten) }} procentpunt t.o.v. gemiddeld).
            <span v-if="detail.bedient.length">Met de buurten die hier vermoedelijk stemmen ernaast.</span>
          </p>
          <div class="tabel-wrap">
            <table class="tabel">
              <thead><tr><th>Kenmerk</th><th v-for="k in kolommen" :key="k.code" class="getal">{{ k.naam }}</th><th class="getal">Gemeente</th></tr></thead>
              <tbody v-for="g in groepen" :key="g.id">
                <tr class="groep"><th :colspan="kolommen.length + 2" scope="colgroup">{{ g.naam }}</th></tr>
                <tr v-for="i in g.indicatoren" :key="i.id">
                  <td>{{ i.naam }}{{ eenheidTekst(i.eenheid, i.naam) }}</td>
                  <td v-for="k in kolommen" :key="k.code" class="getal">{{ metEenheid(waarde(k.code, i.id), i.eenheid) }}</td>
                  <td class="getal gedempt">{{ metEenheid(waarde(winkel.manifest.code, i.id), i.eenheid) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <BronVermelding :bronnen="['cbs-kerncijfers', 'kiesraad']" extra="Kansenkaart: pijplijn/kansen.py." />
    </template>
  </template>
</template>

<style scoped>
.klikbaar { cursor: pointer; }
.klikbaar.gekozen td { background: var(--surface2); }
tfoot td { border-top: 2px solid var(--border-sterk); font-weight: 600; }
.groep th { text-align: left; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); padding-top: 14px; }
</style>
