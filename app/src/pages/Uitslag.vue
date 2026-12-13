<script setup lang="ts">
import { computed } from 'vue'
import Aantekeningen from '../components/Aantekeningen.vue'
import BronVermelding from '../components/BronVermelding.vue'
import Kerncijfer from '../components/Kerncijfer.vue'
import Staven, { type Staaf } from '../components/Staven.vue'
import VerkiezingKiezer from '../components/VerkiezingKiezer.vue'
import { datum, getal, procent, verschil } from '../lib/opmaak.ts'
import { grootste, lijstregels, opkomst, uitgebracht } from '../lib/uitslag.ts'
import { useGemeente } from '../stores/gemeente.ts'
import { token, useThema } from '../stores/thema.ts'

const winkel = useGemeente()
const thema = useThema()

const regels = computed(() => {
  if (!winkel.manifest || !winkel.uitslag) return []
  return lijstregels(winkel.manifest, winkel.uitslag, winkel.vorige)
    .sort((a, b) => b.stemmen - a.stemmen)
})
const heeftZetels = computed(() => regels.value.some((r) => r.zetels !== undefined))

// Lijsten onder de 1% maken de grafiek lang zonder iets te laten zien: die
// tellen we samen. De tabel eronder noemt ze allemaal.
const staven = computed<Staaf[]>(() => {
  void thema.versie
  const groot = regels.value.filter((r, i) => r.aandeel >= 0.01 || i < 8)
  const klein = regels.value.filter((r) => !groot.includes(r))
  const rijen: Staaf[] = groot.map((r) => ({
    sleutel: String(r.nr), naam: r.partij.naam, waarde: r.aandeel, kleur: r.partij.kleur, tekst: procent(r.aandeel),
    extra: winkel.vorige ? (r.nieuw ? 'nieuw' : verschil(r.verschil)) : undefined,
    extraKlasse: r.verschil === null ? '' : r.verschil > 0.05 ? 'plus' : r.verschil < -0.05 ? 'min' : '',
  }))
  if (klein.length) {
    const som = klein.reduce((a, r) => a + r.aandeel, 0)
    rijen.push({ sleutel: 'overig', naam: `Overige lijsten (${klein.length})`, waarde: som, kleur: token('--border-sterk'), tekst: procent(som), extra: winkel.vorige ? '' : undefined })
  }
  return rijen
})

const cijfers = computed(() => {
  const u = winkel.uitslag
  if (!u) return null
  const nu = opkomst(u)
  const toen = winkel.vorige ? opkomst(winkel.vorige.uitslag) : null
  return {
    opkomst: nu,
    opkomstVerschil: nu !== null && toen !== null ? (nu - toen) * 100 : null,
    uitgebracht: uitgebracht(u),
  }
})

const bureaus = computed(() => {
  const u = winkel.uitslag
  if (!u) return []
  return u.stembureaus.map((b) => {
    const kolom = grootste(b.stemmen)
    const lijst = kolom >= 0 ? u.lijsten[kolom] : null
    const partij = lijst ? winkel.partijen.get(lijst.partij) : null
    return { ...b, buurtnaam: b.buurt ? winkel.buurtnaam.get(b.buurt) ?? b.buurt : '–', partij, aandeel: kolom >= 0 && b.geldig ? b.stemmen[kolom] / b.geldig : null }
  })
})
</script>

<template>
  <template v-if="winkel.manifest && winkel.uitslag && winkel.verkiezing">
    <h1 class="section-title">{{ winkel.verkiezing.naam }} in {{ winkel.manifest.naam }}</h1>
    <p class="section-sub">Verkiezing van {{ datum(winkel.verkiezing.datum) }}.</p>

    <div class="filterrij geen-druk"><VerkiezingKiezer /></div>

    <div class="tegels">
      <Kerncijfer
        label="Opkomst" :waarde="procent(cijfers?.opkomst)"
        :toelichting="cijfers?.opkomstVerschil != null && winkel.vorige ? `${verschil(cijfers.opkomstVerschil)} procentpunt t.o.v. ${winkel.vorige.regel.naam}` : undefined"
      />
      <Kerncijfer label="Uitgebrachte stemmen" :waarde="getal(cijfers?.uitgebracht)" :toelichting="winkel.uitslag.kiesgerechtigden ? `van ${getal(winkel.uitslag.kiesgerechtigden)} kiesgerechtigden` : undefined" />
      <Kerncijfer label="Blanco en ongeldig" :waarde="getal(winkel.uitslag.blanco + winkel.uitslag.ongeldig)" :toelichting="`${getal(winkel.uitslag.blanco)} blanco, ${getal(winkel.uitslag.ongeldig)} ongeldig`" />
      <Kerncijfer v-if="winkel.uitslag.zetels" label="Raadszetels" :waarde="getal(winkel.uitslag.zetels.aantal)" :toelichting="`kiesdeler ${getal(winkel.uitslag.zetels.kiesdeler)} stemmen`" />
      <Kerncijfer v-else label="Stembureaus" :waarde="getal(winkel.uitslag.stembureaus.length)" />
    </div>

    <Aantekeningen :aantekeningen="winkel.uitslag.aantekeningen" />

    <section class="card" style="margin-top: 16px">
      <h2>Uitslag per lijst</h2>
      <p class="toelichting">
        Aandeel van de geldige stemmen<span v-if="winkel.vorige">, met het verschil in procentpunten ten opzichte van {{ winkel.vorige.regel.naam }}</span>.
      </p>
      <Staven :staven="staven" />
      <details class="uitklap" open>
        <summary>Tabel met alle lijsten</summary>
        <div class="tabel-wrap">
          <table class="tabel">
            <thead>
              <tr>
                <th>Lijst</th><th class="getal">Stemmen</th><th class="getal">Aandeel</th>
                <th v-if="winkel.vorige" class="getal">Verschil</th><th v-if="heeftZetels" class="getal">Zetels</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in regels" :key="r.nr">
                <td>
                  <span class="naamcel"><span class="stip" :style="{ background: r.partij.kleur }"></span>{{ r.naam }}</span>
                </td>
                <td class="getal">{{ getal(r.stemmen) }}</td>
                <td class="getal">{{ procent(r.aandeel) }}</td>
                <td v-if="winkel.vorige" class="getal" :class="{ plus: (r.verschil ?? 0) > 0.05, min: (r.verschil ?? 0) < -0.05 }">
                  <template v-if="r.nieuw"><span class="gedempt">nieuw</span></template>
                  <template v-else>{{ verschil(r.verschil) }}<span v-if="r.vorigeVia" class="gedempt" :title="r.vorigeVia === 'onderdelen' ? 'Vergeleken met de optelsom van de partijen die toen apart meededen' : 'Vergeleken met de gezamenlijke lijst waarop deze partij toen meedeed'"> *</span></template>
                </td>
                <td v-if="heeftZetels" class="getal">{{ r.zetels ?? '–' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="regels.some((r) => r.vorigeVia)" class="toelichting">
          * De partij deed de vorige keer onder een andere vlag mee (samen met een andere partij, of juist apart). Het verschil is berekend met de lijsten die toen bij haar hoorden.
        </p>
      </details>
    </section>

    <section class="card" style="margin-top: 16px">
      <h2>Per stembureau</h2>
      <p class="toelichting">
        Een stembureau zegt waar is gestemd, niet waar de kiezers wonen: je mag in elk stembureau van je gemeente stemmen.
      </p>
      <div class="tabel-wrap">
        <table class="tabel">
          <thead><tr><th>Stembureau</th><th>Buurt</th><th class="getal">Geldige stemmen</th><th>Grootste lijst</th><th class="getal">Aandeel</th></tr></thead>
          <tbody>
            <tr v-for="b in bureaus" :key="b.id">
              <td>
                {{ b.naam }}
                <span v-if="b.soort !== 'vast'" class="badge" :title="winkel.manifest.soorten_stembureau[b.soort]">{{ b.soort }}</span>
              </td>
              <td>{{ b.buurtnaam }}</td>
              <td class="getal">{{ getal(b.geldig) }}</td>
              <td><span v-if="b.partij" class="naamcel"><span class="stip" :style="{ background: b.partij.kleur }"></span>{{ b.partij.kort }}</span></td>
              <td class="getal">{{ procent(b.aandeel) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <BronVermelding :bronnen="['kiesraad']" />
  </template>
</template>

<style scoped>
.tegels { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-top: 16px; }
.badge { margin-left: 6px; }
</style>
