<script setup lang="ts">
import { CircleAlert, CircleCheck, KeyRound, Smartphone } from '@lucide/vue'
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ApiFout, foutTekst, haal, stuur, tokenUitFragment, veiligPad } from '../lib/api.ts'
import { gebruikPasskey, maakPasskey, passkeyFout, passkeysMogelijk } from '../lib/webauthn.ts'

// Inloggen in stappen: wachtwoord, dan de tweede stap. Een nieuw account
// stelt die tweede stap hier eerst in. De api beslist; deze pagina vraagt
// alleen wat de api nodig heeft en bewaart niets.

type Stap = 'wachtwoord' | 'tweede' | 'setup' | 'setup-totp' | 'codes' | 'vergeten' | 'verstuurd' | 'link' | 'link-ongeldig'
type Opties = Record<string, unknown> & { challenge: string }

const route = useRoute()
const stap = ref<Stap>('wachtwoord')
const bezig = ref(false)
const fout = ref('')
const melding = ref('')

const email = ref('')
const wachtwoord = ref('')
const code = ref('')
const ticket = ref('')
const kan = ref({ code: false, passkey: false })
const passkeyOpties = ref<Opties | null>(null)
const totp = ref<{ geheim: string; otpauth: string; qr: string } | null>(null)
const backupCodes = ref<string[]>([])
const bewaard = ref(false)
const link = ref<{ doel: 'uitnodiging' | 'reset'; token: string; naam: string; email: string } | null>(null)
const nieuw = ref('')
const herhaal = ref('')
const kop = ref<HTMLElement | null>(null)

const passkeys = passkeysMogelijk()
const terug = computed(() => veiligPad(route.query.terug))
const titel = computed(() => ({
  wachtwoord: 'Inloggen',
  tweede: 'Tweede stap',
  setup: 'Stel je tweede stap in',
  'setup-totp': 'Code-app instellen',
  codes: 'Bewaar je backup-codes',
  vergeten: 'Wachtwoord vergeten',
  verstuurd: 'Kijk in je mail',
  link: link.value?.doel === 'reset' ? 'Kies een nieuw wachtwoord' : 'Welkom',
  'link-ongeldig': 'Deze link werkt niet meer',
}[stap.value]))

/** Naar een andere stap: fout weg, en de focus op de kop, zodat ook wie niet
 *  kijkt hoort dat er iets is veranderd. */
async function naar(volgende: Stap) {
  stap.value = volgende
  fout.value = ''
  code.value = ''
  await nextTick()
  kop.value?.focus()
}

async function doe(actie: () => Promise<void>) {
  if (bezig.value) return
  bezig.value = true
  fout.value = ''
  try { await actie() }
  catch (e) { fout.value = e instanceof ApiFout || e instanceof Error ? foutTekst(e) : 'Dat is niet gelukt.' }
  finally { bezig.value = false }
}

/** Ingelogd: de pagina opnieuw laden op het doel, zodat de hele schil met de
 *  nieuwe sessie begint en niets van vóór het inloggen onthoudt. */
function binnen() { window.location.assign(terug.value) }

interface Aangemeld { ok: boolean; backupCodes?: string[]; backupCodesOver?: number }
function naAanmelden(antwoord: Aangemeld) {
  if (antwoord.backupCodes?.length) {
    backupCodes.value = antwoord.backupCodes
    return naar('codes')
  }
  binnen()
}

onMounted(async () => {
  const uitLink = tokenUitFragment(window.location.hash)
  if (uitLink) {
    // Het token meteen uit de adresbalk: het hoort niet in de geschiedenis of
    // in een schermafbeelding te blijven staan.
    window.history.replaceState(null, '', window.location.pathname)
    try {
      const info = await stuur<{ doel: 'uitnodiging' | 'reset'; naam: string; email: string }>('toegang/token', { token: uitLink.token })
      link.value = { ...info, token: uitLink.token }
      stap.value = 'link'
    } catch (e) {
      stap.value = 'link-ongeldig'
      fout.value = foutTekst(e)
    }
    return
  }
  // Al ingelogd? Dan valt hier niets te doen.
  try { if ((await haal<{ ingelogd: boolean }>('ik')).ingelogd) binnen() } catch { /* de melding komt bij het inloggen zelf */ }
})

const metWachtwoord = () => doe(async () => {
  const r = await stuur<{ stap: 'tweede' | 'setup'; ticket: string; kan?: { code: boolean; passkey: boolean }; opties?: Opties }>(
    'login', { email: email.value, wachtwoord: wachtwoord.value })
  wachtwoord.value = ''
  ticket.value = r.ticket
  if (r.stap === 'setup') return naar('setup')
  kan.value = r.kan ?? { code: true, passkey: false }
  passkeyOpties.value = r.opties ?? null
  await naar('tweede')
})

const metCode = () => doe(async () => {
  naAanmelden(await stuur<Aangemeld>('login/code', { ticket: ticket.value, code: code.value }))
})

const metPasskeyAlsTweede = () => doe(async () => {
  if (!passkeyOpties.value) throw new Error('Log opnieuw in.')
  let antwoord
  try { antwoord = await gebruikPasskey(passkeyOpties.value) } catch (e) { throw new Error(passkeyFout(e)) }
  naAanmelden(await stuur<Aangemeld>('login/passkey', { ticket: ticket.value, antwoord }))
})

const metAlleenPasskey = () => doe(async () => {
  const r = await haal<{ id: string; opties: Opties }>('login/passkey-opties')
  let antwoord
  try { antwoord = await gebruikPasskey(r.opties) } catch (e) { throw new Error(passkeyFout(e)) }
  naAanmelden(await stuur<Aangemeld>('login/passkey', { id: r.id, antwoord }))
})

const kiesTotp = () => doe(async () => {
  totp.value = await stuur<{ geheim: string; otpauth: string; qr: string }>('setup/totp-start', { ticket: ticket.value })
  await naar('setup-totp')
})

const bevestigTotp = () => doe(async () => {
  naAanmelden(await stuur<Aangemeld>('setup/totp', { ticket: ticket.value, code: code.value }))
})

const kiesPasskey = () => doe(async () => {
  const r = await stuur<{ opties: Opties }>('setup/passkey-start', { ticket: ticket.value })
  let antwoord
  try { antwoord = await maakPasskey(r.opties) } catch (e) { throw new Error(passkeyFout(e)) }
  naAanmelden(await stuur<Aangemeld>('setup/passkey', { ticket: ticket.value, antwoord, naam: 'Passkey' }))
})

const vraagReset = () => doe(async () => {
  const r = await stuur<{ tekst: string }>('wachtwoord-vergeten', { email: email.value })
  melding.value = r.tekst
  await naar('verstuurd')
})

const kiesWachtwoord = () => doe(async () => {
  if (!link.value) return
  if (nieuw.value !== herhaal.value) throw new Error('De twee wachtwoorden zijn niet gelijk.')
  const r = await stuur<{ email: string }>('toegang/wachtwoord', { token: link.value.token, wachtwoord: nieuw.value })
  email.value = r.email
  melding.value = link.value.doel === 'reset'
    ? 'Je wachtwoord is gewijzigd. Log in met je nieuwe wachtwoord.'
    : 'Je wachtwoord is ingesteld. Log in; daarna stel je je tweede stap in.'
  nieuw.value = ''
  herhaal.value = ''
  link.value = null
  await naar('wachtwoord')
})

const geheimInBlokken = computed(() => totp.value?.geheim.replace(/(.{4})/g, '$1 ').trim() ?? '')
</script>

<template>
  <div class="pagina smal">
    <div class="card">
      <h1 ref="kop" class="section-title" tabindex="-1">{{ titel }}</h1>

      <p v-if="melding && stap === 'wachtwoord'" class="melding goed" role="status">
        <CircleCheck :size="16" aria-hidden="true" /><span>{{ melding }}</span>
      </p>
      <p v-if="fout" class="melding fout" role="alert">
        <CircleAlert :size="16" aria-hidden="true" /><span>{{ fout }}</span>
      </p>

      <!-- 1. e-mailadres en wachtwoord -->
      <template v-if="stap === 'wachtwoord'">
        <p class="section-sub">
          Een account is alleen nodig voor het campagnedeel: de kansenkaart en de wijkduiding van je partij.
          Alle uitslagen, ook per kandidaat, zijn zonder inloggen te zien.
        </p>
        <form class="formulier" @submit.prevent="metWachtwoord">
          <div class="veld">
            <label for="email">E-mailadres</label>
            <input id="email" v-model="email" type="email" autocomplete="username" required />
          </div>
          <div class="veld">
            <label for="wachtwoord">Wachtwoord</label>
            <input id="wachtwoord" v-model="wachtwoord" type="password" autocomplete="current-password" required />
          </div>
          <div class="knoppenrij">
            <button class="knop hoofd" type="submit" :disabled="bezig">Inloggen</button>
            <button class="knop kaal" type="button" @click="naar('vergeten')">Wachtwoord vergeten?</button>
          </div>
        </form>
        <div v-if="passkeys" class="of">
          <button class="knop" type="button" :disabled="bezig" @click="metAlleenPasskey">
            <KeyRound :size="16" aria-hidden="true" /> Inloggen met een passkey
          </button>
        </div>
        <p class="hulp">Geen account? Accounts worden aangemaakt door de beheerder van je partij; je kunt je niet zelf aanmelden.</p>
      </template>

      <!-- 2. de tweede stap -->
      <template v-else-if="stap === 'tweede'">
        <p class="section-sub">Je wachtwoord klopt. Bevestig nu met je tweede stap.</p>
        <div v-if="kan.passkey && passkeys" class="formulier">
          <div><button class="knop hoofd" type="button" :disabled="bezig" @click="metPasskeyAlsTweede">
            <KeyRound :size="16" aria-hidden="true" /> Gebruik je passkey
          </button></div>
        </div>
        <form v-if="kan.code" class="formulier" @submit.prevent="metCode">
          <div class="veld">
            <label for="code">Code uit je app, of een backup-code</label>
            <input id="code" v-model="code" type="text" inputmode="text" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" required />
          </div>
          <div class="knoppenrij">
            <button class="knop" :class="{ hoofd: !(kan.passkey && passkeys) }" type="submit" :disabled="bezig">Bevestigen</button>
            <button class="knop kaal" type="button" @click="naar('wachtwoord')">Opnieuw beginnen</button>
          </div>
        </form>
        <p v-if="kan.passkey && !passkeys && !kan.code" class="melding" role="alert">
          Dit account gebruikt een passkey, en deze browser ondersteunt die niet. Probeer een andere browser of een backup-code.
        </p>
      </template>

      <!-- 3. eerste keer: een tweede stap kiezen -->
      <template v-else-if="stap === 'setup'">
        <p class="section-sub">
          Naast je wachtwoord heb je een tweede stap nodig. Zonder kun je niet inloggen. Kies wat bij je past; later kun je er een bijzetten.
        </p>
        <div class="keuzes">
          <button v-if="passkeys" class="card keuze" type="button" :disabled="bezig" @click="kiesPasskey">
            <KeyRound :size="20" aria-hidden="true" />
            <span><strong>Passkey</strong><br />Je vingerafdruk, gezicht of de pincode van dit apparaat, of een beveiligingssleutel. Het snelst.</span>
          </button>
          <button class="card keuze" type="button" :disabled="bezig" @click="kiesTotp">
            <Smartphone :size="20" aria-hidden="true" />
            <span><strong>Code-app</strong><br />Een app op je telefoon die elke halve minuut een code van zes cijfers geeft.</span>
          </button>
        </div>
      </template>

      <template v-else-if="stap === 'setup-totp' && totp">
        <ol class="stappen">
          <li>Open een code-app op je telefoon (bijvoorbeeld de authenticator van je wachtwoordbeheerder) en scan deze code.</li>
        </ol>
        <img class="qr" :src="totp.qr" alt="QR-code om de code-app in te stellen" width="200" height="200" />
        <details class="uitklap">
          <summary>Scannen lukt niet? Typ de sleutel over</summary>
          <p class="geheim">{{ geheimInBlokken }}</p>
        </details>
        <form class="formulier" @submit.prevent="bevestigTotp">
          <div class="veld">
            <label for="setupcode">2. Typ de code van zes cijfers die de app nu toont</label>
            <input id="setupcode" v-model="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" required />
          </div>
          <div class="knoppenrij">
            <button class="knop hoofd" type="submit" :disabled="bezig">Bevestigen</button>
            <button class="knop kaal" type="button" @click="naar('setup')">Terug</button>
          </div>
        </form>
      </template>

      <!-- 4. backup-codes: één keer te zien -->
      <template v-else-if="stap === 'codes'">
        <p class="section-sub">
          Je tweede stap staat aan en je bent ingelogd. Met deze codes kom je er nog in als je je telefoon of passkey kwijt bent.
          Elke code werkt één keer, en ze worden <strong>niet opnieuw getoond</strong>.
        </p>
        <ul class="codes"><li v-for="c in backupCodes" :key="c">{{ c }}</li></ul>
        <label class="vink"><input v-model="bewaard" type="checkbox" /> Ik heb de codes bewaard op een veilige plek</label>
        <div class="knoppenrij" style="margin-top: 14px">
          <button class="knop hoofd" type="button" :disabled="!bewaard" @click="binnen">Verder</button>
        </div>
      </template>

      <!-- wachtwoord vergeten -->
      <template v-else-if="stap === 'vergeten'">
        <p class="section-sub">Vul je e-mailadres in. Je krijgt een link om een nieuw wachtwoord te kiezen; je tweede stap blijft daarna nodig.</p>
        <form class="formulier" @submit.prevent="vraagReset">
          <div class="veld">
            <label for="resetmail">E-mailadres</label>
            <input id="resetmail" v-model="email" type="email" autocomplete="username" required />
          </div>
          <div class="knoppenrij">
            <button class="knop hoofd" type="submit" :disabled="bezig">Stuur de link</button>
            <button class="knop kaal" type="button" @click="naar('wachtwoord')">Terug naar inloggen</button>
          </div>
        </form>
      </template>

      <template v-else-if="stap === 'verstuurd'">
        <p class="section-sub">{{ melding }} De link is een uur geldig.</p>
        <div class="knoppenrij" style="margin-top: 16px">
          <button class="knop" type="button" @click="melding = ''; naar('wachtwoord')">Terug naar inloggen</button>
        </div>
      </template>

      <!-- een uitnodiging of reset: wachtwoord kiezen -->
      <template v-else-if="stap === 'link' && link">
        <p class="section-sub">
          <template v-if="link.doel === 'uitnodiging'">Dag {{ link.naam }}. Kies een wachtwoord voor je account ({{ link.email }}).</template>
          <template v-else>Kies een nieuw wachtwoord voor {{ link.email }}.</template>
        </p>
        <form class="formulier" @submit.prevent="kiesWachtwoord">
          <!-- Voor de wachtwoordbeheerder: bij welk account hoort dit wachtwoord? -->
          <input class="alleen-lezer" type="email" autocomplete="username" :value="link.email" readonly tabindex="-1" aria-hidden="true" />
          <div class="veld">
            <label for="nieuw">Wachtwoord</label>
            <input id="nieuw" v-model="nieuw" type="password" autocomplete="new-password" minlength="12" required aria-describedby="nieuwhulp" />
            <span id="nieuwhulp" class="hulp">Minstens 12 tekens. Een zin van een paar woorden is sterk en te onthouden.</span>
          </div>
          <div class="veld">
            <label for="herhaal">Nog een keer</label>
            <input id="herhaal" v-model="herhaal" type="password" autocomplete="new-password" minlength="12" required />
          </div>
          <div class="knoppenrij"><button class="knop hoofd" type="submit" :disabled="bezig">Wachtwoord opslaan</button></div>
        </form>
      </template>

      <template v-else-if="stap === 'link-ongeldig'">
        <p class="section-sub">Een link werkt één keer en verloopt vanzelf. Vraag de beheerder van je partij om een nieuwe uitnodiging, of vraag hieronder een nieuwe link aan als je al een wachtwoord had.</p>
        <div class="knoppenrij" style="margin-top: 16px">
          <button class="knop" type="button" @click="naar('vergeten')">Nieuwe link aanvragen</button>
          <button class="knop kaal" type="button" @click="naar('wachtwoord')">Naar inloggen</button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.smal { max-width: 520px; }
.of { margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--border); }
.hulp { font-size: 12px; color: var(--text-muted); margin-top: 16px; }
.keuzes { display: grid; gap: 10px; margin-top: 16px; }
.keuze { display: flex; gap: 12px; align-items: flex-start; text-align: left; cursor: pointer; background: var(--surface); line-height: var(--regel); }
.keuze:hover { background: var(--hover); border-color: var(--border-sterk); }
.keuze:disabled { opacity: 0.5; cursor: not-allowed; }
.keuze svg { flex: none; margin-top: 2px; }
.stappen { margin: 16px 0 0; padding-left: 20px; }
/* De QR-code altijd op wit: een scanner leest donker-op-licht. */
.qr { display: block; margin: 12px 0; background: #fff; padding: 8px; border-radius: var(--hoek-sm); }
.geheim { font-family: var(--mono); font-size: 14px; margin-top: 8px; word-break: break-all; user-select: all; }
.vink { display: flex; gap: 8px; align-items: center; }
</style>
