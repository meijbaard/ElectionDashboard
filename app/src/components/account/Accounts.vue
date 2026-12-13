<script setup lang="ts">
import { CircleAlert, CircleCheck } from '@lucide/vue'
import { onMounted, ref } from 'vue'
import { foutTekst, haal, moment, stuur, vraag } from '../../lib/api.ts'
import type { Toegang } from '../../lib/soorten.ts'

// Alle accounts, alleen voor de platformbeheerder: deactiveren, en herstellen
// als iemand zijn tweede stap kwijt is.

interface Account {
  id: number; naam: string; email: string; platformrol: string | null; actief: boolean
  aangenomen: boolean; totp: boolean; passkeys: number; laatstIngelogd: string | null
  isZelf: boolean; toegang: Toegang[]
}

const accounts = ref<Account[]>([])
const bezig = ref(false)
const fout = ref('')
const gelukt = ref('')

async function laad() {
  try { accounts.value = (await haal<{ gebruikers: Account[] }>('beheer/gebruikers')).gebruikers }
  catch (e) { fout.value = foutTekst(e) }
}
onMounted(laad)

async function doe(actie: () => Promise<string>) {
  if (bezig.value) return
  bezig.value = true
  fout.value = ''
  gelukt.value = ''
  try { gelukt.value = await actie() }
  catch (e) { fout.value = foutTekst(e) }
  finally {
    bezig.value = false
    await laad()
  }
}

const zetActief = (a: Account, actief: boolean) => {
  if (!actief && !window.confirm(`Het account van ${a.naam} deactiveren? ${a.naam} wordt overal uitgelogd en kan niet meer inloggen.`)) return
  return doe(async () => {
    await vraag('PUT', `beheer/gebruikers/${a.id}`, { actief })
    return actief ? `Het account van ${a.naam} is weer actief.` : `Het account van ${a.naam} is gedeactiveerd.`
  })
}

const herstel = (a: Account) => {
  if (!window.confirm(`Het account van ${a.naam} herstellen? Wachtwoord en tweede stap vervallen; ${a.naam} krijgt een nieuwe uitnodiging per mail.`)) return
  return doe(async () => {
    await stuur(`beheer/gebruikers/${a.id}/herstel`)
    return `Het account van ${a.naam} is hersteld; er is een nieuwe uitnodiging verstuurd.`
  })
}

const stappen = (a: Account) => [a.totp ? 'code-app' : '', a.passkeys ? `${a.passkeys} passkey${a.passkeys === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ') || 'geen'
const toegangTekst = (a: Account) => {
  if (a.platformrol === 'admin') return 'Platformbeheerder'
  return a.toegang.map((t) => `${t.gemeenteNaam}: ${t.partij ?? 'alle partijen'}${t.rol === 'partij_beheerder' ? ' (beheerder)' : ''}`).join('; ') || 'geen'
}
</script>

<template>
  <section class="card" aria-labelledby="kop-accounts">
    <h2 id="kop-accounts">Alle accounts</h2>
    <p class="toelichting">Herstellen is voor wie zijn telefoon en backup-codes kwijt is: het account begint dan opnieuw met een uitnodiging.</p>

    <p v-if="gelukt" class="melding goed" role="status"><CircleCheck :size="16" aria-hidden="true" /><span>{{ gelukt }}</span></p>
    <p v-if="fout" class="melding fout" role="alert"><CircleAlert :size="16" aria-hidden="true" /><span>{{ fout }}</span></p>

    <div class="tabel-wrap ruimte">
      <table class="tabel">
        <thead>
          <tr><th>Naam</th><th>E-mailadres</th><th>Toegang</th><th>Tweede stap</th><th>Stand</th><th>Laatst ingelogd</th><th><span class="alleen-lezer">Acties</span></th></tr>
        </thead>
        <tbody>
          <tr v-for="a in accounts" :key="a.id">
            <td>{{ a.naam }}<span v-if="a.isZelf" class="gedempt"> (jij)</span></td>
            <td>{{ a.email }}</td>
            <td>{{ toegangTekst(a) }}</td>
            <td>{{ stappen(a) }}</td>
            <td>{{ !a.actief ? 'Gedeactiveerd' : a.aangenomen ? 'In gebruik' : 'Uitgenodigd' }}</td>
            <td>{{ moment(a.laatstIngelogd) }}</td>
            <td>
              <div v-if="!a.isZelf" class="knoppenrij">
                <button class="knop" type="button" :disabled="bezig" @click="zetActief(a, !a.actief)">
                  {{ a.actief ? 'Deactiveren' : 'Activeren' }}<span class="alleen-lezer"> {{ a.naam }}</span>
                </button>
                <button class="knop" type="button" :disabled="bezig" @click="herstel(a)">Herstellen<span class="alleen-lezer"> {{ a.naam }}</span></button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.ruimte { margin-top: 12px; }
</style>
