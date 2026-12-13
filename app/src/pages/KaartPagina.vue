<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import BronVermelding from '../components/BronVermelding.vue'
import Kaart, { type Kaartpunt, type Vulling } from '../components/Kaart.vue'
import Staven, { type Staaf } from '../components/Staven.vue'
import VerkiezingKiezer from '../components/VerkiezingKiezer.vue'
import { laadGebieden } from '../lib/data.ts'
import { grootteschaal, verschilschaal, type Schaal } from '../lib/kleur.ts'
import { getal, procent, verschil } from '../lib/opmaak.ts'
import type { GebiedFeature } from '../lib/soorten.ts'
import { aandeelVanPartij, buurtcijfers, grootste, standVanPartij } from '../lib/uitslag.ts'
import { useGemeente } from '../stores/gemeente.ts'
import { token, useThema } from '../stores/thema.ts'

type Laag = 'grootste' | 'aandeel' | 'verschil'
const winkel = useGemeente()
const thema = useThema()
const gebieden = shallowRef<GebiedFeature[]>([])
const laag = ref<Laag>('grootste')
const partijId = ref<string | null>(null)
const gekozen = ref<string | null>(null)

async function laad() {
  if (!winkel.slug) return
  gebieden.value = (await laadGebieden(winkel.slug)).features.filter((f) => f.properties.soort === 'buurt')
}
onMounted(laad)
watch(() => winkel.slug, () => { gekozen.value = null; laad() })

/** Partijen in deze verkiezing, grootste eerst. */
const partijen = computed(() => {
  const u = winkel.uitslag
  if (!u) return []
  return [...u.lijsten].sort((a, b) => b.stemmen - a.stemmen).map((l) => winkel.partijen.get(l.partij)!).filter(Boolean)
})
watch(partijen, (lijst) => {
  if (!lijst.some((p) => p.id === partijId.value)) partijId.value = lijst[0]?.id ?? null
}, { immediate: true })
const partij = computed(() => (partijId.value ? winkel.partijen.get(partijId.value) ?? null : null))

const cijfers = computed(() => (winkel.manifest && winkel.uitslag ? buurtcijfers(winkel.manifest, winkel.uitslag) : new Map()))
const gemeenteAandeel = computed(() => {
  const u = winkel.uitslag
  if (!u || !partij.value || !winkel.verkiezingId) return null
  const stand = standVanPartij(partij.value, winkel.verkiezingId, u)
  return stand && u.geldig ? stand.stemmen / u.geldig : null
})

interface Rij {
  code: string; naam: string; geldig: number | null; bureaus: string; via: string | null
  waarde: number | null; tekst: string; kleur: string | null; partijKleur?: string
}

const schaal = computed<Schaal | null>(() => {
  void thema.versie
  const u = winkel.uitslag
  if (!u || !partij.value || !winkel.verkiezingId || laag.value === 'grootste') return null
  const waarden: number[] = []
  for (const cijfer of cijfers.value.values()) {
    const aandeel = aandeelVanPartij(partij.value, winkel.verkiezingId, u, cijfer.stemmen, cijfer.geldig)
    if (aandeel === null) continue
    waarden.push(laag.value === 'aandeel' ? aandeel : (aandeel - (gemeenteAandeel.value ?? 0)) * 100)
  }
  if (!waarden.length) return null
  return laag.value === 'aandeel'
    ? grootteschaal(waarden, token('--schaal-licht'), token('--schaal-vol'))
    : verschilschaal(waarden, token('--verschil-laag'), token('--verschil-midden'), token('--verschil-hoog'))
})

const rijen = computed<Rij[]>(() => {
  const u = winkel.uitslag
  const m = winkel.manifest
  if (!u || !m || !winkel.verkiezingId) return []
  return m.buurten.map((buurt) => {
    const cijfer = cijfers.value.get(buurt.code)
    const rij: Rij = {
      code: buurt.code, naam: buurt.naam, geldig: cijfer && !cijfer.viaBuurt ? cijfer.geldig : null,
      bureaus: cijfer && !cijfer.viaBuurt ? cijfer.stembureaus.map((b: { naam: string }) => b.naam).join(', ') : '',
      via: cijfer?.viaBuurt ? winkel.buurtnaam.get(cijfer.viaBuurt) ?? null : null,
      waarde: null, tekst: '–', kleur: null,
    }
    if (!cijfer) return rij
    if (laag.value === 'grootste') {
      const kolom = grootste(cijfer.stemmen)
      const p = kolom >= 0 ? winkel.partijen.get(u.lijsten[kolom].partij) : null
      if (p) {
        rij.waarde = cijfer.stemmen[kolom] / cijfer.geldig
        rij.tekst = `${p.kort} ${procent(rij.waarde)}`
        rij.kleur = p.kleur
        rij.partijKleur = p.kleur
      }
    } else if (partij.value && schaal.value) {
      const aandeel = aandeelVanPartij(partij.value, winkel.verkiezingId!, u, cijfer.stemmen, cijfer.geldig)
      if (aandeel !== null) {
        if (laag.value === 'aandeel') {
          rij.waarde = aandeel
          rij.tekst = procent(aandeel)
        } else {
          rij.waarde = (aandeel - (gemeenteAandeel.value ?? 0)) * 100
          rij.tekst = `${verschil(rij.waarde)} pp`
        }
        rij.kleur = schaal.value.kleur(rij.waarde)
      }
    }
    return rij
  })
})

const vulling = computed<Record<string, Vulling>>(() => {
  const uit: Record<string, Vulling> = {}
  for (const rij of rijen.value) {
    const regels = [rij.naam, rij.tekst]
    if (rij.via) regels.push(`geen eigen stembureau; cijfers van ${rij.via}`)
    else if (!rij.kleur && rij.tekst === '–') regels[1] = 'geen stembureau'
    uit[rij.code] = { kleur: rij.kleur, afgeleid: !!rij.via, tekst: regels.join('\n') }
  }
  return uit
})

const punten = computed<Kaartpunt[]>(() => {
  const teltMee = new Set(winkel.manifest?.telt_mee_in_buurt ?? [])
  return (winkel.uitslag?.stembureaus ?? []).filter((b) => b.punt).map((b) => ({
    id: b.id, punt: b.punt!, gewoon: teltMee.has(b.soort),
    naam: `${b.naam}${teltMee.has(b.soort) ? '' : ` (${b.soort}; telt niet mee in de buurt)`} · ${getal(b.geldig)} stemmen`,
  }))
})

const legendaGrootste = computed(() => {
  const gezien = new Map<string, { naam: string; kleur: string }>()
  const u = winkel.uitslag
  if (!u) return []
  for (const cijfer of cijfers.value.values()) {
    const kolom = grootste(cijfer.stemmen)
    const p = kolom >= 0 ? winkel.partijen.get(u.lijsten[kolom].partij) : null
    if (p) gezien.set(p.id, { naam: p.naam, kleur: p.kleur })
  }
  return [...gezien.values()]
})
const klasseTekst = (van: number, tot: number) => {
  if (laag.value === 'aandeel') return `${Math.round(van * 1000) / 10}–${Math.round(tot * 1000) / 10}%`
  if (van === -Infinity) return `onder ${verschil(tot)}`
  if (tot === Infinity) return `boven ${verschil(van)}`
  return `${verschil(van)} tot ${verschil(tot)}`
}

// De uitslag van de gekozen buurt, met het gemeentecijfer als streepje.
const detail = computed(() => {
  const u = winkel.uitslag
  if (!gekozen.value || !u) return null
  const cijfer = cijfers.value.get(gekozen.value)
  const naam = winkel.buurtnaam.get(gekozen.value) ?? gekozen.value
  if (!cijfer) return { naam, staven: [] as Staaf[], via: null, geldig: 0, bureaus: [] as string[] }
  const staven: Staaf[] = u.lijsten
    .map((lijst, kolom) => ({ lijst, stemmen: cijfer.stemmen[kolom] as number }))
    .filter((r) => r.stemmen > 0)
    .sort((a, b) => b.stemmen - a.stemmen)
    .slice(0, 10)
    .map(({ lijst, stemmen }) => {
      const p = winkel.partijen.get(lijst.partij)!
      return { sleutel: String(lijst.nr), naam: p.naam, waarde: stemmen / cijfer.geldig, merk: u.geldig ? lijst.stemmen / u.geldig : undefined, kleur: p.kleur, tekst: procent(stemmen / cijfer.geldig) }
    })
  return {
    naam, staven, geldig: cijfer.geldig,
    via: cijfer.viaBuurt ? winkel.buurtnaam.get(cijfer.viaBuurt) ?? null : null,
    bureaus: cijfer.stembureaus.map((b: { naam: string }) => b.naam),
  }
})
const gesorteerd = computed(() => [...rijen.value].sort((a, b) => (b.waarde ?? -Infinity) - (a.waarde ?? -Infinity)))
</script>

<template>
  <template v-if="winkel.manifest && winkel.uitslag && winkel.verkiezing">
    <h1 class="section-title">Kaart: {{ winkel.verkiezing.naam }} in {{ winkel.manifest.naam }}</h1>
    <p class="section-sub">
      De uitslag per buurt is de optelsom van de gewone stembureaus die er staan. Omdat je overal in je gemeente mag
      stemmen, benadert dat de buurt; het is geen telling van de bewoners.
    </p>

    <div class="filterrij geen-druk">
      <VerkiezingKiezer />
      <div class="veld">
        <label for="laag">Toon</label>
        <select id="laag" v-model="laag">
          <option value="grootste">Grootste lijst per buurt</option>
          <option value="aandeel">Aandeel van één partij</option>
          <option value="verschil">Verschil met het gemeentecijfer</option>
        </select>
      </div>
      <div v-if="laag !== 'grootste'" class="veld">
        <label for="partij">Partij</label>
        <select id="partij" v-model="partijId">
          <option v-for="p in partijen" :key="p.id" :value="p.id">{{ p.naam }}</option>
        </select>
      </div>
    </div>

    <div class="rooster twee">
      <section class="card">
        <Kaart v-if="gebieden.length" :gebieden="gebieden" :vulling="vulling" :punten="punten" :gekozen="gekozen" @kies="gekozen = $event" />
        <div class="legenda">
          <template v-if="laag === 'grootste'">
            <span v-for="item in legendaGrootste" :key="item.naam" class="item"><span class="stip" :style="{ background: item.kleur }"></span>{{ item.naam }}</span>
          </template>
          <template v-else-if="schaal">
            <span class="item gedempt">{{ laag === 'aandeel' ? `Aandeel ${partij?.kort}:` : `${partij?.kort} t.o.v. gemeente (${procent(gemeenteAandeel)}), in procentpunten:` }}</span>
            <span v-for="k in schaal.klassen" :key="k.van" class="item"><span class="stip" :style="{ background: k.kleur }"></span>{{ klasseTekst(k.van, k.tot) }}</span>
          </template>
          <span class="item"><span class="stip leeg"></span>geen stembureau</span>
          <span class="item"><span class="stip gestippeld"></span>cijfers van de buurt ernaast</span>
          <span class="item"><span class="rondje vol"></span>stembureau</span>
          <span class="item"><span class="rondje"></span>station of bijzonder stembureau</span>
        </div>
      </section>

      <section class="card">
        <template v-if="detail">
          <h2>{{ detail.naam }}</h2>
          <p v-if="detail.via" class="toelichting">
            Geen eigen stembureau. Hieronder de uitslag van {{ detail.via }}, waar het dichtstbijzijnde stembureau staat: een aanname over waar de bewoners stemmen.
          </p>
          <p v-else-if="detail.staven.length" class="toelichting">{{ getal(detail.geldig) }} geldige stemmen in {{ detail.bureaus.join(', ') }}.</p>
          <p v-else class="toelichting">In deze buurt staat geen stembureau en er is geen stembureau in de buurt om naar te verwijzen.</p>
          <Staven v-if="detail.staven.length" :staven="detail.staven" merk-uitleg="Het streepje is het aandeel in de hele gemeente" />
          <p v-if="detail.staven.length" class="toelichting" style="margin-top: 8px">Het streepje is het aandeel in de hele gemeente.</p>
        </template>
        <template v-else>
          <h2>Kies een buurt</h2>
          <p class="toelichting">Klik op een buurt op de kaart of in de tabel om de uitslag daar te zien, naast het gemeentecijfer.</p>
        </template>
      </section>
    </div>

    <section class="card" style="margin-top: 16px">
      <h2>Alle buurten</h2>
      <div class="tabel-wrap">
        <table class="tabel">
          <thead>
            <tr>
              <th>Buurt</th>
              <th>{{ laag === 'grootste' ? 'Grootste lijst' : laag === 'aandeel' ? `Aandeel ${partij?.kort ?? ''}` : `Verschil ${partij?.kort ?? ''}` }}</th>
              <th class="getal">Geldige stemmen</th><th>Stembureaus</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="rij in gesorteerd" :key="rij.code" class="klikbaar" :class="{ gekozen: gekozen === rij.code }" tabindex="0" @click="gekozen = rij.code" @keydown.enter="gekozen = rij.code">
              <td>{{ rij.naam }}</td>
              <td>
                <span class="naamcel"><span class="stip" :class="{ leeg: !rij.kleur }" :style="rij.kleur ? { background: rij.kleur } : {}"></span>{{ rij.tekst }}</span>
              </td>
              <td class="getal">{{ getal(rij.geldig) }}</td>
              <td class="gedempt">{{ rij.via ? `geen; cijfers van ${rij.via}` : rij.bureaus || 'geen' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <BronVermelding :bronnen="['kiesraad', 'cbs-kaart', 'pdok-locatieserver']" />
  </template>
</template>

<style scoped>
.legenda { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 12px; font-size: 12.5px; }
.item { display: inline-flex; align-items: center; gap: 6px; }
.stip.leeg { background: var(--geen-data); border: 1px solid var(--border); }
.stip.gestippeld { background: transparent; border: 1px dashed var(--border-sterk); }
.rondje { width: 10px; height: 10px; border-radius: 50%; border: 2px solid var(--text); display: inline-block; }
.rondje.vol { background: var(--text); }
.klikbaar { cursor: pointer; }
.klikbaar.gekozen td { background: var(--surface2); }
</style>
