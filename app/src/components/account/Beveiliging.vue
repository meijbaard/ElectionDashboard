<script setup lang="ts">
import { CircleAlert, CircleCheck, KeyRound, Trash2 } from '@lucide/vue'
import { computed, nextTick, onMounted, ref } from 'vue'
import { ApiFout, foutTekst, haal, moment, stuur, wis } from '../../lib/api.ts'
import type { Sessie } from '../../lib/soorten.ts'
import { maakPasskey, passkeyFout, passkeysMogelijk } from '../../lib/webauthn.ts'

// De eigen beveiliging: passkeys, de code-app, backup-codes en het wachtwoord.
// Wie hier iets wijzigt, bevestigt eerst zijn wachtwoord; de api eist dat en
// deze pagina vraagt er dan om.

const props = defineProps<{ sessie: Sessie }>()
const emit = defineEmits<{ gewijzigd: [] }>()

interface Passkey { id: number; naam: string; aangemaakt: string; laatstGebruikt: string | null }
type Opties = Record<string, unknown> & { challenge: string }

const passkeys = ref<Passkey[]>([])
const bezig = ref(false)
const fout = ref('')
const gelukt = ref('')
const passkeyNaam = ref('')
const totp = ref<{ id: string; geheim: string; qr: string } | null>(null)
const totpCode = ref('')
const nieuweCodes = ref<string[]>([])
const huidig = ref('')
const nieuw = ref('')
const herhaal = ref('')

const kanPasskeys = passkeysMogelijk()
const factoren = computed(() => props.sessie.factoren ?? { totp: false, passkeys: 0, backupCodes: 0 })
const enigeStap = computed(() => (factoren.value.totp ? 1 : 0) + factoren.value.passkeys <= 1)

// ─── opnieuw het wachtwoord bevestigen ───────────────────────────────────────
const venster = ref<HTMLDialogElement | null>(null)
const bevestigWachtwoord = ref('')
const bevestigFout = ref('')
let naBevestiging: ((gelukt: boolean) => void) | null = null

function vraagBevestiging(): Promise<boolean> {
  bevestigWachtwoord.value = ''
  bevestigFout.value = ''
  venster.value?.showModal()
  return new Promise((klaar) => { naBevestiging = klaar })
}
async function bevestig() {
  try {
    await stuur('beveiliging/herbevestig', { wachtwoord: bevestigWachtwoord.value })
    venster.value?.close('ok')
  } catch (e) { bevestigFout.value = foutTekst(e) }
}
function vensterDicht() {
  naBevestiging?.(venster.value?.returnValue === 'ok')
  naBevestiging = null
  bevestigWachtwoord.value = ''
}

/** Voert een actie uit; vraagt de api om herbevestiging, dan eerst het
 *  wachtwoord en daarna dezelfde actie nog eens. */
async function doe(actie: () => Promise<string | void>) {
  if (bezig.value) return
  bezig.value = true
  fout.value = ''
  gelukt.value = ''
  try {
    let tekst
    try { tekst = await actie() }
    catch (e) {
      if (!(e instanceof ApiFout) || !e.herbevestigen) throw e
      if (!(await vraagBevestiging())) return
      tekst = await actie()
    }
    if (tekst) gelukt.value = tekst
    await laad()
    emit('gewijzigd')
  } catch (e) { fout.value = foutTekst(e) }
  finally { bezig.value = false }
}

async function laad() {
  passkeys.value = (await haal<{ passkeys: Passkey[] }>('passkeys')).passkeys
}
onMounted(() => { laad().catch((e) => { fout.value = foutTekst(e) }) })

const voegPasskeyToe = () => doe(async () => {
  const r = await stuur<{ id: string; opties: Opties }>('passkeys/opties')
  let antwoord
  try { antwoord = await maakPasskey(r.opties) } catch (e) { throw new Error(passkeyFout(e)) }
  await stuur('passkeys', { id: r.id, antwoord, naam: passkeyNaam.value.trim() || 'Passkey' })
  passkeyNaam.value = ''
  return 'De passkey is toegevoegd.'
})

const verwijderPasskey = (p: Passkey) => {
  if (!window.confirm(`De passkey "${p.naam}" verwijderen? Je kunt er daarna niet meer mee inloggen.`)) return
  return doe(async () => { await wis(`passkeys/${p.id}`); return 'De passkey is verwijderd.' })
}

const startTotp = () => doe(async () => {
  totp.value = await stuur<{ id: string; geheim: string; qr: string }>('beveiliging/totp-start')
  totpCode.value = ''
  await nextTick()
  document.getElementById('totpcode')?.focus()
})

const bevestigTotp = () => doe(async () => {
  if (!totp.value) return
  await stuur('beveiliging/totp', { id: totp.value.id, code: totpCode.value })
  totp.value = null
  return 'De code-app is ingesteld.'
})

const verwijderTotp = () => {
  if (!window.confirm('De code-app verwijderen? Je logt daarna alleen nog in met je passkey of een backup-code.')) return
  return doe(async () => { await wis('beveiliging/totp'); return 'De code-app is verwijderd.' })
}

const maakCodes = () => {
  if (!window.confirm('Nieuwe backup-codes maken? De oude werken daarna niet meer.')) return
  return doe(async () => {
    nieuweCodes.value = (await stuur<{ backupCodes: string[] }>('beveiliging/backup-codes')).backupCodes
  })
}

const wijzigWachtwoord = () => doe(async () => {
  if (nieuw.value !== herhaal.value) throw new Error('De twee nieuwe wachtwoorden zijn niet gelijk.')
  await stuur('beveiliging/wachtwoord', { huidig: huidig.value, nieuw: nieuw.value })
  huidig.value = ''
  nieuw.value = ''
  herhaal.value = ''
  return 'Je wachtwoord is gewijzigd. Op andere apparaten ben je uitgelogd.'
})

const geheimInBlokken = computed(() => totp.value?.geheim.replace(/(.{4})/g, '$1 ').trim() ?? '')
</script>

<template>
  <section class="card" aria-labelledby="kop-beveiliging">
    <h2 id="kop-beveiliging">Beveiliging</h2>
    <p class="toelichting">Je logt in met je wachtwoord en een tweede stap. Er blijft altijd minstens één tweede stap over.</p>

    <p v-if="gelukt" class="melding goed" role="status"><CircleCheck :size="16" aria-hidden="true" /><span>{{ gelukt }}</span></p>
    <p v-if="fout" class="melding fout" role="alert"><CircleAlert :size="16" aria-hidden="true" /><span>{{ fout }}</span></p>

    <h3>Passkeys</h3>
    <p v-if="!passkeys.length" class="gedempt klein">Nog geen passkey. Met een passkey log je in met je vingerafdruk, gezicht of de pincode van je apparaat.</p>
    <div v-else class="tabel-wrap">
      <table class="tabel">
        <thead><tr><th>Naam</th><th>Toegevoegd</th><th>Laatst gebruikt</th><th><span class="alleen-lezer">Actie</span></th></tr></thead>
        <tbody>
          <tr v-for="p in passkeys" :key="p.id">
            <td>{{ p.naam }}</td>
            <td>{{ moment(p.aangemaakt) }}</td>
            <td>{{ moment(p.laatstGebruikt) }}</td>
            <td class="getal">
              <button class="knop" type="button" :disabled="bezig || (enigeStap && !factoren.totp)" :title="enigeStap && !factoren.totp ? 'Dit is je enige tweede stap' : undefined" @click="verwijderPasskey(p)">
                <Trash2 :size="14" aria-hidden="true" /> Verwijderen<span class="alleen-lezer"> {{ p.naam }}</span>
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <form v-if="kanPasskeys" class="filterrij" @submit.prevent="voegPasskeyToe">
      <div class="veld">
        <label for="passkeynaam">Naam voor een nieuwe passkey</label>
        <input id="passkeynaam" v-model="passkeyNaam" type="text" maxlength="80" placeholder="Bijvoorbeeld: laptop thuis" autocomplete="off" />
      </div>
      <button class="knop" type="submit" :disabled="bezig"><KeyRound :size="16" aria-hidden="true" /> Passkey toevoegen</button>
    </form>
    <p v-else class="gedempt klein">Deze browser ondersteunt geen passkeys.</p>

    <h3>Code-app</h3>
    <p class="klein">
      <span class="badge">{{ factoren.totp ? 'Ingesteld' : 'Niet ingesteld' }}</span>
      <span class="gedempt"> Een app op je telefoon die elke halve minuut een code geeft.</span>
    </p>
    <div v-if="!totp" class="knoppenrij ruimte">
      <button class="knop" type="button" :disabled="bezig" @click="startTotp">{{ factoren.totp ? 'Vervangen door een nieuwe' : 'Instellen' }}</button>
      <button v-if="factoren.totp" class="knop" type="button" :disabled="bezig || factoren.passkeys === 0" :title="factoren.passkeys === 0 ? 'Dit is je enige tweede stap' : undefined" @click="verwijderTotp">Verwijderen</button>
    </div>
    <div v-else class="totp">
      <img class="qr" :src="totp.qr" alt="QR-code om de code-app in te stellen" width="180" height="180" />
      <form class="formulier" @submit.prevent="bevestigTotp">
        <p class="klein">Scan de code met je app, of typ de sleutel over: <span class="geheim">{{ geheimInBlokken }}</span></p>
        <div class="veld">
          <label for="totpcode">Code van zes cijfers uit de app</label>
          <input id="totpcode" v-model="totpCode" type="text" inputmode="numeric" autocomplete="one-time-code" required />
        </div>
        <div class="knoppenrij">
          <button class="knop hoofd" type="submit" :disabled="bezig">Bevestigen</button>
          <button class="knop" type="button" @click="totp = null">Annuleren</button>
        </div>
      </form>
    </div>

    <h3>Backup-codes</h3>
    <p class="klein">
      <span class="badge">{{ factoren.backupCodes }} over</span>
      <span class="gedempt"> Voor als je je telefoon of passkey kwijt bent. Elke code werkt één keer.</span>
    </p>
    <div v-if="nieuweCodes.length" class="melding info" role="status">
      <div>
        <strong>Je nieuwe codes. Bewaar ze nu: ze worden niet opnieuw getoond.</strong>
        <ul class="codes"><li v-for="c in nieuweCodes" :key="c">{{ c }}</li></ul>
        <button class="knop" type="button" @click="nieuweCodes = []">Ik heb ze bewaard</button>
      </div>
    </div>
    <div v-else class="knoppenrij ruimte"><button class="knop" type="button" :disabled="bezig" @click="maakCodes">Nieuwe codes maken</button></div>

    <h3>Wachtwoord wijzigen</h3>
    <form class="formulier smal" @submit.prevent="wijzigWachtwoord">
      <input class="alleen-lezer" type="email" autocomplete="username" :value="sessie.email" readonly tabindex="-1" aria-hidden="true" />
      <div class="veld"><label for="huidig">Huidig wachtwoord</label><input id="huidig" v-model="huidig" type="password" autocomplete="current-password" required /></div>
      <div class="veld">
        <label for="nieuwww">Nieuw wachtwoord</label>
        <input id="nieuwww" v-model="nieuw" type="password" autocomplete="new-password" minlength="12" required aria-describedby="wwhulp" />
        <span id="wwhulp" class="hulp">Minstens 12 tekens.</span>
      </div>
      <div class="veld"><label for="herhaalww">Nieuw wachtwoord, nog een keer</label><input id="herhaalww" v-model="herhaal" type="password" autocomplete="new-password" minlength="12" required /></div>
      <div><button class="knop" type="submit" :disabled="bezig">Wachtwoord wijzigen</button></div>
    </form>

    <dialog ref="venster" class="venster" aria-labelledby="kop-bevestig" @close="vensterDicht">
      <form @submit.prevent="bevestig">
        <h2 id="kop-bevestig">Bevestig je wachtwoord</h2>
        <p class="toelichting">Voor een wijziging in je beveiliging vragen we je wachtwoord opnieuw. Dat geldt daarna tien minuten.</p>
        <p v-if="bevestigFout" class="melding fout" role="alert"><CircleAlert :size="16" aria-hidden="true" /><span>{{ bevestigFout }}</span></p>
        <div class="formulier">
          <input class="alleen-lezer" type="email" autocomplete="username" :value="sessie.email" readonly tabindex="-1" aria-hidden="true" />
          <div class="veld"><label for="bevestigww">Wachtwoord</label><input id="bevestigww" v-model="bevestigWachtwoord" type="password" autocomplete="current-password" required /></div>
          <div class="knoppenrij">
            <button class="knop hoofd" type="submit">Bevestigen</button>
            <button class="knop" type="button" @click="venster?.close('nee')">Annuleren</button>
          </div>
        </div>
      </form>
    </dialog>
  </section>
</template>

<style scoped>
h3 { font-size: 13px; font-weight: 650; margin-top: 22px; padding-top: 16px; border-top: 1px solid var(--border); }
.klein { font-size: 13px; margin-top: 6px; }
.ruimte { margin-top: 10px; }
.smal { max-width: 380px; }
.totp { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start; margin-top: 10px; }
.totp .formulier { margin-top: 0; flex: 1 1 240px; }
.qr { background: #fff; padding: 8px; border-radius: var(--hoek-sm); }
.geheim { font-family: var(--mono); word-break: break-all; user-select: all; }
.venster { background: var(--surface); color: var(--text); border: 1px solid var(--border-sterk); border-radius: var(--hoek); padding: 20px; max-width: min(420px, calc(100vw - 32px)); }
.venster::backdrop { background: rgb(0 0 0 / 0.55); }
.venster h2 { font-size: 16px; }
</style>
