<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import BronVermelding from '../components/BronVermelding.vue'
import Lijngrafiek, { type Reeks } from '../components/Lijngrafiek.vue'
import { laadLandelijk } from '../lib/data.ts'
import { leesbaarOp, meng, middengrens, verschilschaal } from '../lib/kleur.ts'
import { getal, procent, verschil } from '../lib/opmaak.ts'
import type { Landelijk, Soort } from '../lib/soorten.ts'
import {
  afgerond, buurtcijfers, landelijkeReeks, landelijkOverHeelNederland, MIN_BUURTEN_SAMENHANG, ontleed, opkomst, opkomstPerBuurt, partijenOpGrootte, raadEnKamer, reeks,
  samenhangPerPaar, stemmenInBuurt, veranderingPerBuurt, verschuivingsregel, waaromNietVergelijkbaar, zuiver,
  type Buurtopkomst, type Waaromniet,
} from '../lib/uitslag.ts'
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
const alsPunten = (fractie: number | null) => (fractie === null ? null : Math.round(fractie * 1000) / 10)

// --- Landelijk ernaast ---
// Alleen deze pagina heeft landelijk.json nodig, dus pas hier laden. Ontbreekt
// het bestand, dan blijft alles zoals het was: geen lijn en geen tabel.
const landelijk = shallowRef<Landelijk | null>(null)
onMounted(() => { laadLandelijk().then((l) => { landelijk.value = l }, () => { landelijk.value = null }) })
const metLandelijk = ref(true)
// Bij één buurt niet: landelijk tegen een handvol stembureaus zegt meer over het stembureau dan over de partij.
// Bij 'alle' niet: een raad- en een Kamercijfer op één lijn vergelijken is precies wat deze pagina afraadt.
const landelijkMogelijk = computed(() => Boolean(landelijk.value) && !buurt.value && soort.value !== 'alle')
/** Per gekozen partij de landelijke reeks, alleen als ze landelijk.json ergens in deze verkiezingen voorkomt. */
const landelijkPer = computed(() => {
  const uit = new Map<string, (number | null)[]>()
  if (!landelijkMogelijk.value) return uit
  for (const r of rijen.value) {
    const waarden = landelijkeReeks(landelijk.value, r.partij, verkiezingen.value)
    if (waarden.some((w) => w !== null)) uit.set(r.partij.id, waarden)
  }
  return uit
})
const toonLandelijk = computed(() => metLandelijk.value && landelijkPer.value.size > 0)

const reeksen = computed<Reeks[]>(() => rijen.value.flatMap((r) => {
  const eigen: Reeks = { sleutel: r.partij.id, naam: r.partij.kort, kleur: r.partij.kleur, waarden: r.punten.map((p) => alsPunten(p.aandeel)) }
  const land = toonLandelijk.value ? landelijkPer.value.get(r.partij.id) : undefined
  // Direct na de eigen lijn, in dezelfde kleur: zo staan ze in de legenda naast elkaar.
  return land ? [eigen, { sleutel: `${r.partij.id}-landelijk`, naam: `${r.partij.kort} landelijk`, kleur: r.partij.kleur, gestreept: true, waarden: land.map(alsPunten) }] : [eigen]
}))
const grafiekBeschrijving = computed(() => {
  const basis = `Lijngrafiek van het stemaandeel per partij in ${gebiedsnaam.value}`
  return toonLandelijk.value ? `${basis}, met per partij de landelijke lijn ter vergelijking; de cijfers staan in de tabel eronder` : `${basis}; de cijfers staan in de tabel eronder`
})

/**
 * De laatste twee verkiezingen van de gekozen soort, per partij hier tegen
 * landelijk. Welke partijen afvallen en wanneer de landelijke kolommen leeg
 * blijven, staat bij verschuivingsregel in uitslag.ts: dezelfde regels als de
 * kansenkaart.
 */
const verschuivingen = computed(() => {
  const vk = verkiezingen.value
  if (!landelijkMogelijk.value || vk.length < 2) return null
  const [i, j] = [vk.length - 2, vk.length - 1]
  const rijenUit = rijen.value.flatMap((r) => {
    const land = landelijkPer.value.get(r.partij.id)
    const regel = verschuivingsregel(landelijk.value, r.partij, r.punten[i], r.punten[j], land?.[i] ?? null, land?.[j] ?? null)
    return regel ? [regel] : []
  })
  return rijenUit.length ? { toen: vk[i], nu: vk[j], rijen: rijenUit } : null
})
/** Partijen in de tabel zonder landelijke vergelijking: ze deden landelijk de ene keer in veel minder gemeenten mee. */
const zonderVergelijking = computed(() => (verschuivingen.value?.rijen ?? []).flatMap((r) => (r.deelname ? [{ naam: r.partij.naam, ...r.deelname }] : [])))
const heelNederland = computed(() => (verschuivingen.value?.rijen ?? []).filter((r) => r.landelijk && landelijkOverHeelNederland(r.partij)).map((r) => r.partij.kort))
const lijnHeelNederland = computed(() => rijen.value.filter((r) => landelijkPer.value.has(r.partij.id) && landelijkOverHeelNederland(r.partij)).map((r) => r.partij.kort))
const lijstje = new Intl.ListFormat('nl', { type: 'conjunction' })
// Zoals in de grafiek: een donkere partijkleur valt op een donkere achtergrond anders weg.
const streepkleur = (kleur: string) => { void thema.versie; return leesbaarOp(kleur, token('--surface')) }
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

// --- Winst en verlies uitgesplitst ---
// Steeds de laatste twee verkiezingen van de gekozen soort; bij 'alle' niet, want
// een raad- tegen een Kamercijfer uitsplitsen meet vooral het verschil tussen die twee.
const laatsteTwee = computed(() => {
  const vk = verkiezingen.value
  return soort.value === 'alle' || vk.length < 2 ? null : { toen: vk[vk.length - 2], nu: vk[vk.length - 1], i: vk.length - 2, j: vk.length - 1 }
})
function redenTekst(reden: Waaromniet, toen: string, nu: string): string {
  if (reden === 'geen-stembureau-toen') return `geen eigen stembureau bij ${toen}`
  if (reden === 'geen-stembureau-nu') return `geen eigen stembureau bij ${nu}`
  if (reden === 'ander-aantal') return 'een ander aantal stembureaus'
  return 'geen geldige stemmen bij een van beide'
}
const metTeken = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + getal(Math.abs(n))

const uitsplitsing = computed(() => {
  const m = winkel.manifest
  const p = laatsteTwee.value
  if (!m || !p) return null
  const [ut, un] = [winkel.uitslagen[p.toen.id], winkel.uitslagen[p.nu.id]]
  let geldig = { toen: ut.geldig, nu: un.geldig }
  if (buurt.value) {
    // In een buurt alleen als het beide keren dezelfde stembureaus waren: anders meet het 'opkomsteffect' een verhuisd stembureau.
    const [a, b] = [buurtcijfers(m, ut).get(buurt.value), buurtcijfers(m, un).get(buurt.value)]
    const reden = waaromNietVergelijkbaar(a, b)
    if (reden) return { ...p, geldig: null, reden: redenTekst(reden, p.toen.naam, p.nu.naam), rijen: [], overgeslagen: [] }
    geldig = { toen: a!.geldig, nu: b!.geldig }
  }
  const overgeslagen: { naam: string; waarom: string }[] = []
  const regels = rijen.value.flatMap((r) => {
    const [a, b] = [r.punten[p.i], r.punten[p.j]]
    if (a.stemmen === null || b.stemmen === null) {
      overgeslagen.push({ naam: r.partij.kort, waarom: `deed niet mee bij ${(a.stemmen === null ? p.toen : p.nu).naam}` })
      return []
    }
    if (!zuiver(a) || !zuiver(b)) {
      overgeslagen.push({ naam: r.partij.kort, waarom: [a, b].some((x) => x.via === 'gezamenlijk') ? 'stond op een gezamenlijke lijst' : 'een van de partijen waaruit ze ontstond deed niet mee' })
      return []
    }
    return [{ partij: r.partij, toen: a.stemmen, nu: b.stemmen, ...afgerond(ontleed({ stemmen: a.stemmen, geldig: geldig.toen }, { stemmen: b.stemmen, geldig: geldig.nu })) }]
  })
  return { ...p, geldig, reden: null, rijen: regels, overgeslagen }
})

// --- Samen bewogen ---
// Per buurt de verandering in aandeel. Alleen voor de hele gemeente: bij één buurt is er niets naast elkaar te zetten.
const samenBewogen = computed(() => {
  const m = winkel.manifest
  const p = laatsteTwee.value
  if (!m || !p || buurt.value) return null
  const v = veranderingPerBuurt(m, rijen.value.map((r) => r.partij), { id: p.toen.id, uitslag: winkel.uitslagen[p.toen.id] }, { id: p.nu.id, uitslag: winkel.uitslagen[p.nu.id] })
  if (!v.partijen.length || !v.buurten.length) return null
  const vergelijkbaar = v.buurten.filter((b) => !b.waaromNiet)
  return {
    ...p, ...v, vergelijkbaar,
    anders: v.buurten.filter((b) => b.waaromNiet),
    afgevallen: rijen.value.filter((r) => !v.partijen.includes(r.partij)).map((r) => r.partij.kort),
    paren: vergelijkbaar.length >= MIN_BUURTEN_SAMENHANG ? samenhangPerPaar(v).filter((x) => x.r !== null) : [],
  }
})
// Twee tinten met grijs in het midden, half gemengd met de ondergrond: de tekst in de cel blijft in de gewone tekstkleur leesbaar.
const celschaal = computed(() => {
  void thema.versie
  const s = samenBewogen.value
  if (!s) return null
  const waarden = s.vergelijkbaar.flatMap((b) => Object.values(b.verandering))
  const zacht = (naam: string) => meng(token('--surface'), token(naam), 0.5)
  return waarden.length ? verschilschaal(waarden, zacht('--verschil-laag'), zacht('--verschil-midden'), zacht('--verschil-hoog')) : null
})
// Hoe breed het grijs is, hangt af van de grootste verandering in de tabel: noem de echte grens, niet 'ongeveer gelijk'.
const grijstot = computed(() => (celschaal.value ? new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 3 }).format(middengrens(celschaal.value)) : ''))
const klasseTekst = (van: number, tot: number) => {
  if (van === -Infinity) return `onder ${verschil(tot)}`
  if (tot === Infinity) return `boven ${verschil(van)}`
  return `${verschil(van)} tot ${verschil(tot)}`
}
// r vergelijkt elke buurt met het gemiddelde van de partij zelf over de buurten, niet met nul:
// twee partijen die overal verloren kunnen een negatieve r hebben. Daarom 'beter dan gemiddeld', niet 'won'.
const lezing = (r: number) => (r >= 0.5
  ? 'waar de een het beter deed dan haar gemiddelde over de buurten, deed de ander dat vaak ook'
  : r <= -0.5 ? 'waar de een het beter deed dan gemiddeld, deed de ander het vaak slechter dan gemiddeld' : 'geen duidelijk patroon')
const r2 = (r: number) => {
  const a = Math.round(r * 100) / 100
  return (a < 0 ? '−' : '') + Math.abs(a).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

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
        Kies tot {{ MAX_REEKSEN }} partijen. Een lijn met een gat betekent dat de partij die keer niet meedeed<span v-if="buurt">, of dat er in de buurt toen geen stembureau stond</span>.<span v-if="toonLandelijk"> De dunne gestreepte lijnen zijn het landelijke aandeel.</span>
      </p>
      <div class="pillen geen-druk" style="margin-top: 10px" role="group" aria-label="Partijen in de grafiek">
        <button
          v-for="p in keuzes" :key="p.id" type="button" class="pil" :aria-pressed="gekozen.includes(p.id)"
          :disabled="!gekozen.includes(p.id) && gekozen.length >= MAX_REEKSEN" @click="wissel(p.id)"
        >
          <span class="stip" :style="{ background: p.kleur }"></span>{{ p.kort }}
        </button>
      </div>
      <div v-if="landelijkPer.size" class="pillen geen-druk" style="margin-top: 8px">
        <button type="button" class="pil" :aria-pressed="metLandelijk" @click="metLandelijk = !metLandelijk">
          <span class="streepje" aria-hidden="true"></span>Landelijk erbij
        </button>
      </div>
      <Lijngrafiek v-if="reeksen.length" :labels="labels" :reeksen="reeksen" :beschrijving="grafiekBeschrijving" />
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
            <template v-if="toonLandelijk">
              <tr v-for="r in rijen.filter((x) => landelijkPer.has(x.partij.id))" :key="`${r.partij.id}-landelijk`" class="gedempt landelijk">
                <td><span class="naamcel"><span class="streepje" :style="{ borderColor: streepkleur(r.partij.kleur) }" aria-hidden="true"></span>{{ r.partij.kort }} landelijk</span></td>
                <td v-for="(w, i) in landelijkPer.get(r.partij.id)" :key="i" class="getal">{{ procent(w) }}</td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <p v-if="heeftSter" class="toelichting">
        * De partij deed die keer onder een andere vlag mee. Bij een gezamenlijke lijst staat de uitslag van die hele lijst; bij partijen die later samengingen de optelsom van de aparte lijsten.
      </p>
      <p v-if="toonLandelijk" class="toelichting">
        De dunne gestreepte lijnen en de gedempte rijen zijn het landelijke aandeel van dezelfde partij, op dezelfde schaal.
        <template v-if="soort === 'GR'">Bij raadsverkiezingen is dat het aandeel in de gemeenten waar de partij op het stembiljet stond, opgeteld uit de tellingen van alle gemeenten.</template>
        <template v-else-if="soort === 'PS'">Dat is de totaaltelling van de Kiesraad, opgeteld over de provincies, als aandeel in de provincies waar de partij op het stembiljet stond.</template>
        <template v-else>Dat is de totaaltelling van de Kiesraad.</template>
        <template v-if="lijnHeelNederland.length">
          Bij {{ lijstje.format(lijnHeelNederland) }} telt de lijn het aandeel in heel Nederland van de partij en de partijen waaruit ze ontstond, opgeteld: die deden niet overal tegelijk samen mee.
        </template>
        Lokale partijen hebben geen landelijke lijn.
      </p>

      <template v-if="verschuivingen">
        <h3 class="tussenkop">Verschuiving hier en landelijk: {{ verschuivingen.toen.naam }} → {{ verschuivingen.nu.naam }}</h3>
        <div class="tabel-wrap">
          <table class="tabel">
            <thead>
              <tr>
                <th>Partij</th>
                <th class="getal">Hier {{ verschuivingen.toen.datum.slice(0, 4) }}</th>
                <th class="getal">Hier {{ verschuivingen.nu.datum.slice(0, 4) }}</th>
                <th class="getal">Verschil hier</th>
                <th class="getal">Verschil landelijk</th>
                <th class="getal">Verwacht nu</th>
                <th class="getal">Afwijking</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in verschuivingen.rijen" :key="r.partij.id">
                <td><span class="naamcel"><span class="stip" :style="{ background: r.partij.kleur }"></span>{{ r.partij.naam }}</span></td>
                <td class="getal">{{ procent(r.toen) }}</td>
                <td class="getal">{{ procent(r.nu) }}</td>
                <td class="getal">{{ verschil(r.hier) }}</td>
                <template v-if="r.landelijk">
                  <td class="getal">{{ verschil(r.landelijk.landelijk) }}</td>
                  <td class="getal">{{ procent(r.landelijk.verwacht) }}</td>
                  <td class="getal"><strong>{{ verschil(r.landelijk.afwijking) }}</strong></td>
                </template>
                <template v-else>
                  <td class="getal">–<span class="gedempt" title="Geen zuivere landelijke vergelijking; zie onder de tabel"> †</span></td>
                  <td class="getal">–</td>
                  <td class="getal">–</td>
                </template>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="zonderVergelijking.length" class="toelichting">
          † Geen zuivere landelijke vergelijking.
          <template v-for="z in zonderVergelijking" :key="z.naam">Landelijk deed {{ z.naam }} bij {{ verschuivingen.toen.naam }} in {{ getal(z.toen) }} gemeenten mee en bij {{ verschuivingen.nu.naam }} in {{ getal(z.nu) }}. </template>
          Bij zo'n verschil in het aantal gemeenten zegt de landelijke verschuiving vooral in welke gemeenten de partij een eigen lijst had, niet hoe haar kiezers bewogen.
          De landelijke lijn in de grafiek laat het aandeel bij elke verkiezing wel zien.
        </p>
        <p class="toelichting">
          Verschillen in procentpunt. 'Verwacht nu' is het aandeel hier bij {{ verschuivingen.toen.naam }} maal de landelijke groeifactor
          (landelijk {{ verschuivingen.nu.datum.slice(0, 4) }} gedeeld door landelijk {{ verschuivingen.toen.datum.slice(0, 4) }}): zo had de partij hier gestaan als ze in verhouding even hard
          was gegroeid of gekrompen als landelijk. Een partij die hier klein is, kan niet evenveel punten winnen als landelijk; daarom deze groeifactor en niet het landelijke verschil.
          De afwijking is het aandeel nu min dat verwachte aandeel: positief betekent dat de partij het hier beter deed dan de landelijke lijn.
        </p>
        <p class="toelichting">
          <template v-if="soort === 'GR'">
            Bij raadsverkiezingen is 'landelijk' het aandeel in de gemeenten waar de partij op het stembiljet stond. Het staat los van de lokale lijsten:
            een lokale partij die stemmen wint of verliest, verschuift de landelijke cijfers niet, maar wel de cijfers hier.
          </template>
          <!-- De spatie na de punt staat binnen de template: tussen twee templates haalt Vue witruimte met een regeleinde weg. -->
          <template v-else-if="soort === 'PS'">'Landelijk' is de totaaltelling van de Kiesraad, opgeteld over de provincies, als aandeel in de provincies waar de partij op het stembiljet stond. </template>
          <template v-else>'Landelijk' is de totaaltelling van de Kiesraad. </template>
          <template v-if="heelNederland.length">Bij {{ lijstje.format(heelNederland) }} gaat 'landelijk' over heel Nederland, met de partijen waaruit ze ontstond opgeteld.</template>
          Een partij die bij een van beide verkiezingen hier op een gezamenlijke lijst stond, staat niet in de tabel: die stemmen zijn niet van haar alleen.
          Ook niet als een van de partijen waaruit ze ontstond hier toen niet meedeed: dan is de optelsom die van een kleinere partij.
        </p>
      </template>
    </section>

    <section v-if="uitsplitsing" class="card" style="margin-top: 16px">
      <h2>Winst en verlies uitgesplitst — {{ gebiedsnaam }}</h2>
      <p class="toelichting">
        {{ uitsplitsing.toen.naam }} → {{ uitsplitsing.nu.naam }}, voor de partijen die hierboven gekozen zijn. Het verschil in stemmen bestaat uit twee delen.
        <template v-if="buurt">
          <strong>Door meer of minder stemmen in de stembureaus van de buurt</strong> is wat de partij had gewonnen of verloren als haar aandeel gelijk was gebleven
          en alleen het aantal geldige stemmen in die stembureaus veranderde. Dat is geen opkomst van de buurt: je mag overal in de gemeente stemmen,
          dus wie hier stemt woont niet per se hier, en wie hier woont kan elders gestemd hebben.
        </template>
        <template v-else>
          <strong>Door opkomst</strong> is wat de partij had gewonnen of verloren als haar aandeel gelijk was gebleven en alleen het aantal stemmers veranderde.
        </template>
        <strong>Door aandeel</strong> is de rest: wat het grotere of kleinere aandeel opleverde, gerekend over de stemmers van nu. Samen is dat precies het verschil.
      </p>
      <p v-if="uitsplitsing.reden" class="gedempt" style="margin-top: 12px">
        In {{ gebiedsnaam }} is dit niet uit te splitsen: de buurt had {{ uitsplitsing.reden }}. Dan stemt er de ene keer een ander deel van de omgeving dan de andere keer,
        en zegt het verschil in stemmers weinig over de buurt zelf.
      </p>
      <template v-else-if="uitsplitsing.geldig">
        <p class="toelichting">
          Geldige stemmen{{ buurt ? ' in de gewone stembureaus van de buurt' : '' }}: {{ getal(uitsplitsing.geldig.toen) }} bij {{ uitsplitsing.toen.naam }} en
          {{ getal(uitsplitsing.geldig.nu) }} bij {{ uitsplitsing.nu.naam }} ({{ metTeken(uitsplitsing.geldig.nu - uitsplitsing.geldig.toen) }}).
        </p>
        <div v-if="uitsplitsing.rijen.length" class="tabel-wrap">
          <table class="tabel">
            <thead>
              <tr>
                <th>Partij</th>
                <th class="getal">Stemmen {{ uitsplitsing.toen.datum.slice(0, 4) }}</th>
                <th class="getal">Stemmen {{ uitsplitsing.nu.datum.slice(0, 4) }}</th>
                <th class="getal">Verschil</th>
                <!-- Per buurt bestaat geen opkomst (zie de kaart over uitgebrachte stemmen), dus daar niet die naam. -->
                <th class="getal" :class="{ lang: buurt }">{{ buurt ? 'Waarvan door meer of minder stemmen in de stembureaus van de buurt' : 'Waarvan door opkomst' }}</th>
                <th class="getal">Waarvan door aandeel</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in uitsplitsing.rijen" :key="r.partij.id">
                <td><span class="naamcel"><span class="stip" :style="{ background: r.partij.kleur }"></span>{{ r.partij.naam }}</span></td>
                <td class="getal">{{ getal(r.toen) }}</td>
                <td class="getal">{{ getal(r.nu) }}</td>
                <td class="getal"><strong>{{ metTeken(r.verschil) }}</strong></td>
                <td class="getal">{{ metTeken(r.opkomsteffect) }}</td>
                <td class="getal">{{ metTeken(r.aandeeleffect) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="gedempt" style="margin-top: 12px">Geen van de gekozen partijen is uit te splitsen.</p>
        <p v-if="uitsplitsing.overgeslagen.length" class="toelichting">
          Niet uitgesplitst: <template v-for="(o, k) in uitsplitsing.overgeslagen" :key="o.naam">{{ k ? '; ' : '' }}{{ o.naam }} ({{ o.waarom }})</template>.
          Bij een gezamenlijke lijst zijn de stemmen niet van de partij alleen; waar een onderdeel ontbrak, is de optelsom die van een kleinere partij.
        </p>
        <p class="toelichting">
          Een voorbeeld: een partij met 20% van 1.000 stemmen heeft er 200. Komen er 1.200 stemmers en houdt ze 20%, dan heeft ze er 240: 40 door {{ buurt ? 'meer stemmen in de stembureaus' : 'opkomst' }}.
          Zakt ze naar 15%, dan heeft ze er 180, en zijn er 60 weg door aandeel (5 punt van 1.200). Samen −20.
          Afgerond op hele stemmen; het deel door aandeel is wat er van het verschil overblijft, zodat de rij altijd optelt.
        </p>
      </template>
    </section>

    <section v-if="samenBewogen" class="card" style="margin-top: 16px">
      <h2>Samen bewogen: {{ samenBewogen.toen.naam }} → {{ samenBewogen.nu.naam }}</h2>
      <p class="toelichting">
        Per buurt de verandering in aandeel van de gekozen partijen, in procentpunt, over de {{ samenBewogen.vergelijkbaar.length }}
        {{ samenBewogen.vergelijkbaar.length === 1 ? 'buurt' : 'buurten' }} die beide keren evenveel eigen gewone stembureaus hadden.
        Blauw is verlies, oranje winst, grijs minder dan {{ grijstot }} punt erbij of eraf; het teken staat er altijd bij.
      </p>
      <p class="toelichting"><strong>
        Dit laat zien welke partijen in dezelfde buurten wonnen en verloren. Het bewijst niet dat kiezers van de ene naar de andere partij gingen:
        met {{ samenBewogen.vergelijkbaar.length }} buurten kan dat ook toeval zijn of door iets anders komen.
      </strong></p>
      <template v-if="samenBewogen.vergelijkbaar.length && celschaal">
        <div class="tabel-wrap">
          <table class="tabel bewogen">
            <thead>
              <tr>
                <th>Buurt</th>
                <th v-for="p in samenBewogen.partijen" :key="p.id" class="getal"><span class="naamcel kolomkop"><span class="stip" :style="{ background: p.kleur }"></span>{{ p.kort }}</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="b in samenBewogen.vergelijkbaar" :key="b.buurt">
                <td>{{ winkel.buurtnaam.get(b.buurt) ?? b.buurt }}</td>
                <td v-for="p in samenBewogen.partijen" :key="p.id" class="getal cel" :style="{ background: celschaal.kleur(b.verandering[p.id]) }">{{ verschil(b.verandering[p.id]) }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr v-if="samenBewogen.buurtenSamen">
                <td>Buurten samen</td>
                <td v-for="p in samenBewogen.partijen" :key="p.id" class="getal">{{ verschil(samenBewogen.buurtenSamen[p.id]) }}</td>
              </tr>
              <tr class="gedempt hele">
                <td>Hele gemeente</td>
                <td v-for="p in samenBewogen.partijen" :key="p.id" class="getal">{{ verschil(samenBewogen.gemeente[p.id]) }}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div class="legenda">
          <span class="item gedempt">Verandering in procentpunt:</span>
          <span v-for="k in celschaal.klassen" :key="k.van" class="item"><span class="stip omrand" :style="{ background: k.kleur }"></span>{{ klasseTekst(k.van, k.tot) }}</span>
        </div>
        <p class="toelichting">
          'Buurten samen' is de verandering over de buurten in de tabel, met hun stemmen opgeteld: dezelfde stemmen als in de cellen erboven, dus de rij om een buurt tegen af te zetten.
          'Hele gemeente' telt ook stations, vervroegd stemmen en bijzondere stembureaus, waarvan de kiezers uit de hele gemeente komen, en de buurten die niet in de tabel staan.
        </p>
      </template>
      <p v-else class="gedempt" style="margin-top: 12px">Geen buurt had beide keren evenveel eigen gewone stembureaus.</p>
      <p v-if="samenBewogen.anders.length" class="toelichting">
        Niet in de tabel: <template v-for="(b, k) in samenBewogen.anders" :key="b.buurt">{{ k ? '; ' : '' }}{{ winkel.buurtnaam.get(b.buurt) ?? b.buurt }} ({{ redenTekst(b.waaromNiet!, samenBewogen.toen.naam, samenBewogen.nu.naam) }})</template>.
        Komt er een stembureau bij of gaat er een weg, dan stemt er een ander deel van de omgeving en meet het verschil vooral dat.
      </p>
      <p v-if="samenBewogen.afgevallen.length" class="toelichting">
        {{ lijstje.format(samenBewogen.afgevallen) }} {{ samenBewogen.afgevallen.length === 1 ? 'staat' : 'staan' }} er niet in: bij een van beide verkiezingen niet meegedaan, op een gezamenlijke lijst, of zonder een van de partijen waaruit ze ontstond.
      </p>

      <h3 class="tussenkop">Samenhang per paar partijen</h3>
      <template v-if="samenBewogen.vergelijkbaar.length >= MIN_BUURTEN_SAMENHANG">
        <div v-if="samenBewogen.paren.length" class="tabel-wrap">
          <table class="tabel">
            <thead><tr><th>Partijen</th><th class="getal">Samenhang (r)</th><th>Wat dat betekent</th></tr></thead>
            <tbody>
              <tr v-for="x in samenBewogen.paren" :key="`${x.a.id}-${x.b.id}`">
                <td class="paar">
                  <span class="naamcel"><span class="stip" :style="{ background: x.a.kleur }"></span>{{ x.a.kort }}</span>
                  en <span class="naamcel"><span class="stip" :style="{ background: x.b.kleur }"></span>{{ x.b.kort }}</span>
                </td>
                <td class="getal">{{ r2(x.r!) }}</td>
                <td class="gedempt">{{ lezing(x.r!) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="gedempt" style="margin-top: 12px">Kies minstens twee partijen die beide keren met een eigen lijst meededen.</p>
        <p class="toelichting">
          De samenhang (correlatiecoëfficiënt r) loopt van −1 tot +1, berekend over de {{ samenBewogen.vergelijkbaar.length }} buurten in de tabel.
          Elke partij wordt daarin afgezet tegen haar eigen gemiddelde verandering over die buurten, niet tegen nul.
          Dicht bij +1: waar de een het beter deed dan haar gemiddelde over de buurten, deed de ander dat ook.
          Dicht bij −1: waar de een het beter deed dan gemiddeld, deed de ander het slechter dan gemiddeld. Rond 0: geen verband.
          Zo kunnen twee partijen die in elke buurt verloren toch een negatieve r hebben: de een verloor het minst waar de ander het meest verloor.
          Partijen die samen een groot deel van de stemmen hebben, staan vanzelf vaak tegenover elkaar: wat de een wint, moet ergens vandaan komen.
          Ook een r dicht bij +1 of −1 bewijst niet dat kiezers van de ene naar de andere partij gingen.
        </p>
      </template>
      <p v-else class="gedempt" style="margin-top: 8px">
        Te weinig buurten om te zeggen welke partijen samen bewogen: er zijn er {{ samenBewogen.vergelijkbaar.length }} te vergelijken en daarvoor zijn er minstens {{ MIN_BUURTEN_SAMENHANG }} nodig.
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
.tussenkop { font-size: 14px; font-weight: 650; margin-top: 20px; }
/* Een streepje als in de grafiek: zo herken je de landelijke lijn ook zonder kleur. */
.streepje { display: inline-block; width: 16px; height: 0; border-top: 2px dashed currentColor; vertical-align: middle; margin-right: 6px; }
.naamcel .streepje { margin-right: 0; }
tfoot td { border-top: 2px solid var(--border-sterk); font-weight: 600; }
/* De hele gemeente als tweede voetregel: een gewone lijn erboven, geen tweede dikke. */
tfoot tr.hele td { border-top-width: 1px; font-weight: 400; }
.legenda { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 12px; font-size: 12.5px; }
.item { display: inline-flex; align-items: center; gap: 6px; }
/* Een rand om de stip: de zachte middentint valt anders weg tegen de kaart. */
.stip.omrand { box-shadow: inset 0 0 0 1px var(--border-sterk); }
/* Tekst in de gewone kleur op een zachte tint; een smalle witte voeg houdt de vlakken uit elkaar. */
.bewogen td.cel { color: var(--text); box-shadow: inset 0 0 0 1px var(--surface); }
.kolomkop { justify-content: flex-end; }
/* Een lange kolomkop mag over twee regels, anders duwt hij de tabel uit de kaart. */
.tabel th.lang { white-space: normal; max-width: 16em; }
.paar .naamcel { display: inline-flex; gap: 6px; }
</style>
