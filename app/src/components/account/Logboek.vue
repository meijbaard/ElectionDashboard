<script setup lang="ts">
import { CircleAlert } from '@lucide/vue'
import { ref } from 'vue'
import { foutTekst, haal, moment } from '../../lib/api.ts'

// Het logboek van inloggen en beheer, alleen voor de platformbeheerder. Het
// wordt pas opgehaald als erom gevraagd wordt.

interface Regel { id: number; tijd: string; actie: string; doel: string | null; details: string | null; ip: string | null; gebruiker: string | null; gemeente: string | null }

const regels = ref<Regel[]>([])
const geladen = ref(false)
const meer = ref(false)
const bezig = ref(false)
const fout = ref('')

async function laad() {
  if (bezig.value) return
  bezig.value = true
  fout.value = ''
  try {
    const laatste = regels.value[regels.value.length - 1]
    const r = await haal<{ regels: Regel[] }>(`beheer/audit${laatste ? `?voor=${laatste.id}` : ''}`)
    regels.value.push(...r.regels)
    meer.value = r.regels.length === 200
    geladen.value = true
  } catch (e) { fout.value = foutTekst(e) }
  finally { bezig.value = false }
}
</script>

<template>
  <section class="card" aria-labelledby="kop-logboek">
    <h2 id="kop-logboek">Logboek</h2>
    <p class="toelichting">Wie is ingelogd en wat er in het beheer is gewijzigd. Regels worden twee jaar bewaard.</p>
    <p v-if="fout" class="melding fout" role="alert"><CircleAlert :size="16" aria-hidden="true" /><span>{{ fout }}</span></p>

    <div v-if="geladen" class="tabel-wrap ruimte">
      <table class="tabel">
        <thead><tr><th>Tijd</th><th>Wie</th><th>Wat</th><th>Op</th><th>Gemeente</th><th>Details</th><th>IP-adres</th></tr></thead>
        <tbody>
          <tr v-for="r in regels" :key="r.id">
            <td class="vast">{{ moment(r.tijd) }}</td>
            <td>{{ r.gebruiker ?? '–' }}</td>
            <td class="code">{{ r.actie }}</td>
            <td class="code">{{ r.doel ?? '' }}</td>
            <td>{{ r.gemeente ?? '' }}</td>
            <td class="code">{{ r.details ?? '' }}</td>
            <td class="code">{{ r.ip ?? '' }}</td>
          </tr>
          <tr v-if="!regels.length"><td colspan="7" class="gedempt">Nog niets vastgelegd.</td></tr>
        </tbody>
      </table>
    </div>
    <div class="knoppenrij ruimte">
      <button v-if="!geladen || meer" class="knop" type="button" :disabled="bezig" @click="laad">{{ geladen ? 'Oudere regels' : 'Logboek tonen' }}</button>
    </div>
  </section>
</template>

<style scoped>
.ruimte { margin-top: 12px; }
.vast { white-space: nowrap; }
.code { font-family: var(--mono); font-size: 12px; word-break: break-word; }
</style>
