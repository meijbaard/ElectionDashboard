// Praat met de api (deploy/api): inloggen, het eigen account en het beheer.
// De schil bewaart geen wachtwoord, code of token; het sessiecookie is voor
// scripts onleesbaar (HttpOnly) en gaat vanzelf mee.

export class ApiFout extends Error {
  status: number
  /** De api wil eerst opnieuw het wachtwoord zien (zie de pagina Account). */
  herbevestigen: boolean
  constructor(status: number, tekst: string, herbevestigen = false) {
    super(tekst)
    this.status = status
    this.herbevestigen = herbevestigen
  }
}

const GEEN_API = 'De inlogdienst is niet bereikbaar. Probeer het over een ogenblik opnieuw.'

export async function vraag<T = Record<string, unknown>>(methode: 'GET' | 'POST' | 'PUT' | 'DELETE', pad: string, body?: unknown): Promise<T> {
  let antwoord: Response
  try {
    antwoord = await fetch(`/api/${pad}`, {
      method: methode,
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      // Alleen naar ons eigen adres: het cookie gaat nooit mee naar elders.
      credentials: 'same-origin',
    })
  } catch {
    throw new ApiFout(0, GEEN_API)
  }
  const soort = antwoord.headers.get('content-type') ?? ''
  if (!soort.includes('application/json')) {
    // Nginx antwoordt met een pagina als de api plat ligt of te veel verzoeken krijgt.
    throw new ApiFout(antwoord.status, antwoord.status === 429 ? 'Te veel pogingen; wacht even en probeer het opnieuw.' : GEEN_API)
  }
  const data = await antwoord.json() as { fout?: string; herbevestigen?: boolean }
  if (!antwoord.ok) throw new ApiFout(antwoord.status, data.fout ?? 'Dat is niet gelukt.', data.herbevestigen === true)
  return data as T
}

export const haal = <T = Record<string, unknown>>(pad: string) => vraag<T>('GET', pad)
export const stuur = <T = Record<string, unknown>>(pad: string, body: unknown = {}) => vraag<T>('POST', pad, body)
export const wis = <T = Record<string, unknown>>(pad: string) => vraag<T>('DELETE', pad)

/** De tekst van een fout, voor in een melding. */
export const foutTekst = (fout: unknown) => (fout instanceof Error ? fout.message : 'Dat is niet gelukt.')

/** Waarheen na het inloggen? Alleen een pad binnen deze site: een adres uit
 *  de link mag de bezoeker niet naar een andere site sturen. */
export function veiligPad(invoer: unknown, standaard = '/account'): string {
  if (typeof invoer !== 'string') return standaard
  if (!/^\/(?![/\\])[^\\\s]*$/.test(invoer)) return standaard
  if (invoer.startsWith('/login') || invoer.startsWith('/api/')) return standaard
  return invoer
}

/** Het token uit een eenmalige link: /login#uitnodiging=… of /login#reset=… */
export function tokenUitFragment(fragment: string): { doel: 'uitnodiging' | 'reset'; token: string } | null {
  const m = /^#?(uitnodiging|reset)=([A-Za-z0-9_-]{20,200})$/.exec(fragment)
  return m ? { doel: m[1] as 'uitnodiging' | 'reset', token: m[2] } : null
}

/** Datum en tijd uit de api ('2026-12-13 09:41:07', kloktijd van de server) als leesbare tekst. */
export function moment(tekst: string | null | undefined): string {
  if (!tekst) return 'nooit'
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(tekst)
  return m ? `${Number(m[3])}-${Number(m[2])}-${m[1]} ${m[4]}:${m[5]}` : tekst
}
