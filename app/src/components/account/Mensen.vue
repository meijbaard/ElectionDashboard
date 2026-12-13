<script setup lang="ts">
import { CircleAlert, CircleCheck, Send, UserMinus, UserPlus } from '@lucide/vue'
import { computed, onMounted, ref, watch } from 'vue'
import { foutTekst, haal, moment, stuur, wis } from '../../lib/api.ts'

// Wie heeft toegang, en mensen uitnodigen. De api bepaalt wat deze beheerder
// mag zien en doen; dit formulier biedt alleen aan wat de api zal toestaan.

interface Partij { id: string; naam: string }
interface Gemeente { slug: string; naam: string; allePartijen: boolean; partijen: Partij[] }
interface Bereik { beheerder: boolean; mailIngesteld: boolean; gemeenten: Gemeente[] }
interface Mens {
  id: number; naam: string; email: string; partij: string | null; rol: string
  actief: boolean; aangenomen: boolean; laatstIngelogd: string | null; isZelf: boolean; magIntrekken: boolean
}

const bereik = ref<Bereik | null>(null)
const slug = ref('')
const mensen = ref<Mens[]>([])
const bezig = ref(false)
const fout = ref('')
const gelukt = ref('')

const email = ref('')
const naam = ref('')
const partij = ref('')
const rol = ref('partij_lid')

const gemeente = computed(() => bereik.value?.gemeenten.find((g) => g.slug === slug.value) ?? null)
const partijNaam = (id: string | null) => (id ? gemeente.value?.partijen.find((p) => p.id === id)?.naam ?? id : 'Alle partijen')
const rolNaam = (r: string) => (r === 'partij_beheerder' ? 'Beheerder' : 'Lid')
// Alleen de platformbeheerder wijst beheerders aan en geeft toegang tot alle partijen.
const magAlles = computed(() => bereik.value?.beheerder === true)

async function laadMensen() {
  mensen.value = []
  if (!slug.value) return
  try {
    mensen.value = (await haal<{ mensen: Mens[] }>(`beheer/gemeenten/${slug.value}/mensen`)).mensen
  } catch (e) { fout.value = foutTekst(e) }
}

onMounted(async () => {
  try {
    bereik.value = await haal<Bereik>('beheer/bereik')
    slug.value = bereik.value.gemeenten[0]?.slug ?? ''
  } catch (e) { fout.value = foutTekst(e) }
})

watch(slug, () => {
  partij.value = magAlles.value ? '' : gemeente.value?.partijen[0]?.id ?? ''
  rol.value = 'partij_lid'
  laadMensen()
})

async function doe(actie: () => Promise<string>) {
  if (bezig.value) return
  bezig.value = true
  fout.value = ''
  gelukt.value = ''
  try { gelukt.value = await actie() }
  catch (e) { fout.value = foutTekst(e) }
  finally {
    bezig.value = false
    await laadMensen()
  }
}

const nodigUit = () => doe(async () => {
  await stuur(`beheer/gemeenten/${slug.value}/mensen`, { email: email.value, naam: naam.value, rol: rol.value, partij: partij.value || null })
  const adres = email.value
  email.value = ''
  naam.value = ''
  return `De uitnodiging is verstuurd naar ${adres}.`
})

const trekIn = (m: Mens) => {
  if (!window.confirm(`De toegang van ${m.naam} tot ${partijNaam(m.partij)} intrekken?`)) return
  return doe(async () => {
    await wis(`beheer/gemeenten/${slug.value}/mensen/${m.id}`)
    return `De toegang van ${m.naam} is ingetrokken.`
  })
}

const opnieuw = (m: Mens) => doe(async () => {
  await stuur(`beheer/gemeenten/${slug.value}/mensen/${m.id}/uitnodiging`)
  return `Er is een nieuwe uitnodiging verstuurd naar ${m.email}.`
})

const stand = (m: Mens) => (!m.actief ? 'Gedeactiveerd' : m.aangenomen ? 'In gebruik' : 'Uitgenodigd')
</script>

<template>
  <section class="card" aria-labelledby="kop-mensen">
    <h2 id="kop-mensen">Toegang beheren</h2>
    <p class="toelichting">
      Er is geen registratieformulier: iemand krijgt alleen toegang doordat jij die uitnodigt.
      <template v-if="!magAlles">Je nodigt leden van je eigen partij uit.</template>
    </p>

    <p v-if="gelukt" class="melding goed" role="status"><CircleCheck :size="16" aria-hidden="true" /><span>{{ gelukt }}</span></p>
    <p v-if="fout" class="melding fout" role="alert"><CircleAlert :size="16" aria-hidden="true" /><span>{{ fout }}</span></p>

    <template v-if="bereik && gemeente">
      <div v-if="bereik.gemeenten.length > 1" class="filterrij">
        <div class="veld">
          <label for="mensen-gemeente">Gemeente</label>
          <select id="mensen-gemeente" v-model="slug">
            <option v-for="g in bereik.gemeenten" :key="g.slug" :value="g.slug">{{ g.naam }}</option>
          </select>
        </div>
      </div>

      <div class="tabel-wrap ruimte">
        <table class="tabel">
          <caption class="alleen-lezer">Wie toegang heeft in {{ gemeente.naam }}</caption>
          <thead>
            <tr><th>Naam</th><th>E-mailadres</th><th>Partij</th><th>Rol</th><th>Stand</th><th>Laatst ingelogd</th><th><span class="alleen-lezer">Acties</span></th></tr>
          </thead>
          <tbody>
            <tr v-for="m in mensen" :key="m.id">
              <td>{{ m.naam }}<span v-if="m.isZelf" class="gedempt"> (jij)</span></td>
              <td>{{ m.email }}</td>
              <td>{{ partijNaam(m.partij) }}</td>
              <td>{{ rolNaam(m.rol) }}</td>
              <td>{{ stand(m) }}</td>
              <td>{{ moment(m.laatstIngelogd) }}</td>
              <td>
                <div v-if="m.magIntrekken" class="knoppenrij">
                  <button v-if="!m.aangenomen && bereik.mailIngesteld" class="knop" type="button" :disabled="bezig" @click="opnieuw(m)">
                    <Send :size="14" aria-hidden="true" /> Opnieuw uitnodigen<span class="alleen-lezer"> {{ m.naam }}</span>
                  </button>
                  <button class="knop" type="button" :disabled="bezig" @click="trekIn(m)">
                    <UserMinus :size="14" aria-hidden="true" /> Intrekken<span class="alleen-lezer"> {{ m.naam }}</span>
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!mensen.length"><td colspan="7" class="gedempt">Nog niemand.</td></tr>
          </tbody>
        </table>
      </div>

      <h3>Iemand uitnodigen in {{ gemeente.naam }}</h3>
      <p v-if="!bereik.mailIngesteld" class="melding info" role="note">
        <CircleAlert :size="16" aria-hidden="true" />
        <span>Op deze server is geen mail ingesteld. Uitnodigen kan nu alleen met het beheerscript op de server.</span>
      </p>
      <form v-else class="filterrij" @submit.prevent="nodigUit">
        <div class="veld"><label for="uit-naam">Naam</label><input id="uit-naam" v-model="naam" type="text" minlength="2" maxlength="120" required autocomplete="off" /></div>
        <div class="veld"><label for="uit-email">E-mailadres</label><input id="uit-email" v-model="email" type="email" required autocomplete="off" /></div>
        <div class="veld">
          <label for="uit-partij">Partij</label>
          <select id="uit-partij" v-model="partij">
            <option v-if="magAlles" value="">Alle partijen</option>
            <option v-for="p in gemeente.partijen" :key="p.id" :value="p.id">{{ p.naam }}</option>
          </select>
        </div>
        <div v-if="magAlles" class="veld">
          <label for="uit-rol">Rol</label>
          <select id="uit-rol" v-model="rol">
            <option value="partij_lid">Lid: mag kijken</option>
            <option value="partij_beheerder">Beheerder: mag ook leden uitnodigen</option>
          </select>
        </div>
        <button class="knop hoofd" type="submit" :disabled="bezig"><UserPlus :size="16" aria-hidden="true" /> Uitnodigen</button>
      </form>
    </template>
    <p v-else-if="bereik" class="gedempt">Er zijn nog geen gemeenten om te beheren.</p>
  </section>
</template>

<style scoped>
h3 { font-size: 13px; font-weight: 650; margin-top: 22px; padding-top: 16px; border-top: 1px solid var(--border); }
.ruimte { margin-top: 12px; }
</style>
