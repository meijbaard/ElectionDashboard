<script setup lang="ts">
import { CircleAlert, CircleCheck, LogOut } from '@lucide/vue'
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import Beveiliging from '../components/account/Beveiliging.vue'
import { foutTekst, haal, stuur, vraag } from '../lib/api.ts'
import type { Sessie, Toegang } from '../lib/soorten.ts'

// Het eigen account: wat je mag zien, je beveiliging, en voor wie beheert het
// toelaten van anderen. De onderdelen voor beheer worden pas geladen als de
// api zegt dat dit account ze mag gebruiken; de api toetst elke aanvraag zelf.

const Mensen = defineAsyncComponent(() => import('../components/account/Mensen.vue'))
const Accounts = defineAsyncComponent(() => import('../components/account/Accounts.vue'))
const Logboek = defineAsyncComponent(() => import('../components/account/Logboek.vue'))

const sessie = ref<Sessie | null>(null)
const fout = ref('')
const gelukt = ref('')
const naam = ref('')
const bezig = ref(false)

async function laad() {
  const ik = await haal<Sessie>('ik')
  if (!ik.ingelogd) {
    // Volledige paginalading: de inlogpagina begint met een schone lei.
    window.location.assign('/login?terug=/account')
    return
  }
  sessie.value = ik
  naam.value = ik.naam ?? ''
}
onMounted(() => { laad().catch((e) => { fout.value = foutTekst(e) }) })

const toegang = computed(() => sessie.value?.toegang ?? [])
const waarheen = (t: Toegang) => (t.partij ? `/${t.gemeente}/partij/${t.partij}/kansen` : `/${t.gemeente}`)
const rolNaam = (t: Toegang) => (t.rol === 'partij_beheerder' ? 'Beheerder' : 'Lid')
// Een aangekondigde samenvoeging komt mee met de eigen partij. Dat is geen
// lidmaatschap van die combinatie, en zo hoort het er ook te staan.
const viaNamen = (t: Toegang) => (t.viaOnderdelen ?? [])
  .map((id) => toegang.value.find((eigen) => eigen.gemeente === t.gemeente && eigen.partij === id)?.partijNaam ?? id).join(' en ')

async function bewaarNaam() {
  if (bezig.value) return
  bezig.value = true
  fout.value = ''
  gelukt.value = ''
  try {
    await vraag('PUT', 'ik', { naam: naam.value })
    gelukt.value = 'Je naam is gewijzigd.'
    await laad()
  } catch (e) { fout.value = foutTekst(e) }
  finally { bezig.value = false }
}

async function logUit(overal: boolean) {
  if (overal && !window.confirm('Op alle apparaten uitloggen?')) return
  try {
    await stuur('logout', { overal })
    // Volledige paginalading: alles wat de schil over deze sessie onthield is weg.
    window.location.assign('/')
  } catch (e) { fout.value = foutTekst(e) }
}
</script>

<template>
  <div class="pagina">
    <h1 class="section-title">Account</h1>
    <p v-if="sessie" class="section-sub">Ingelogd als {{ sessie.naam }} ({{ sessie.email }}).</p>

    <p v-if="gelukt" class="melding goed" role="status"><CircleCheck :size="16" aria-hidden="true" /><span>{{ gelukt }}</span></p>
    <p v-if="fout" class="melding fout" role="alert"><CircleAlert :size="16" aria-hidden="true" /><span>{{ fout }}</span></p>

    <template v-if="sessie">
      <div class="rooster gelijk">
        <section class="card" aria-labelledby="kop-toegang">
          <h2 id="kop-toegang">Wat je mag zien</h2>
          <p v-if="sessie.beheerder" class="toelichting">
            Je bent platformbeheerder: je ziet het campagnedeel (kansenkaart en wijkduiding) van elke partij in elke gemeente.
            <RouterLink to="/">Kies een gemeente</RouterLink>.
          </p>
          <template v-else-if="toegang.length">
            <p class="toelichting">Het campagnedeel (kansenkaart en wijkduiding) waar je account toegang toe geeft. Voor de uitslagen, ook per kandidaat, is geen account nodig.</p>
            <ul class="lijst">
              <li v-for="t in toegang" :key="`${t.gemeente}/${t.partij ?? ''}`">
                <RouterLink :to="waarheen(t)">{{ t.gemeenteNaam ?? t.gemeente }}: {{ t.partij ? t.partijNaam ?? t.partij : 'alle partijen' }}</RouterLink>
                <span v-if="t.viaOnderdelen?.length" class="badge">Vooruitblik, via {{ viaNamen(t) }}</span>
                <span v-else class="badge">{{ rolNaam(t) }}</span>
              </li>
            </ul>
          </template>
          <p v-else class="toelichting">Je account geeft op dit moment geen toegang tot het campagnedeel van een partij. Vraag de beheerder van je partij om je toe te laten. De uitslagen zijn voor iedereen te zien.</p>
        </section>

        <section class="card" aria-labelledby="kop-gegevens">
          <h2 id="kop-gegevens">Je gegevens</h2>
          <form class="formulier" @submit.prevent="bewaarNaam">
            <div class="veld"><label for="naam">Naam</label><input id="naam" v-model="naam" type="text" minlength="2" maxlength="120" required autocomplete="name" /></div>
            <div><button class="knop" type="submit" :disabled="bezig || naam === sessie.naam">Naam wijzigen</button></div>
          </form>
          <div class="knoppenrij uit">
            <button class="knop" type="button" @click="logUit(false)"><LogOut :size="16" aria-hidden="true" /> Uitloggen</button>
            <button class="knop" type="button" @click="logUit(true)">Overal uitloggen</button>
          </div>
        </section>
      </div>

      <Beveiliging class="blok" :sessie="sessie" @gewijzigd="laad" />
      <Mensen v-if="sessie.beheert" class="blok" />
      <Accounts v-if="sessie.beheerder" class="blok" />
      <Logboek v-if="sessie.beheerder" class="blok" />
    </template>
  </div>
</template>

<style scoped>
.blok { margin-top: 16px; }
.lijst { list-style: none; padding: 0; margin: 12px 0 0; display: grid; gap: 8px; }
.lijst li { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.uit { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--border); }
</style>
