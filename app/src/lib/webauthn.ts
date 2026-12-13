// Passkeys in de browser. De api stuurt de opties als JSON (met base64url waar
// de browser bytes wil) en verwacht het antwoord in dezelfde vorm terug.
// Zelf omgezet in plaats van een bibliotheek: het zijn een paar velden.

export function naarBytes(tekst: string): ArrayBuffer {
  const b64 = tekst.replace(/-/g, '+').replace(/_/g, '/')
  const binair = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
  const uit = new Uint8Array(binair.length)
  for (let i = 0; i < binair.length; i++) uit[i] = binair.charCodeAt(i)
  return uit.buffer
}

export function naarTekst(bytes: ArrayBuffer | null | undefined): string | undefined {
  if (!bytes) return undefined
  let binair = ''
  for (const b of new Uint8Array(bytes)) binair += String.fromCharCode(b)
  return btoa(binair).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const passkeysMogelijk = () => typeof window !== 'undefined' && 'PublicKeyCredential' in window && Boolean(navigator.credentials)

interface Verwijzing { id: string; type?: string; transports?: string[] }
type Opties = Record<string, unknown> & { challenge: string }

const verwijzingen = (lijst: unknown) =>
  ((lijst as Verwijzing[] | undefined) ?? []).map((v) => ({ type: 'public-key' as const, id: naarBytes(v.id), transports: v.transports as AuthenticatorTransport[] | undefined }))

/** Een fout van de browser als leesbare tekst. Afbreken door de gebruiker is geen storing. */
export function passkeyFout(fout: unknown): string {
  const naam = (fout as { name?: string })?.name
  if (naam === 'NotAllowedError' || naam === 'AbortError') return 'De passkey is niet gebruikt. Probeer het opnieuw als dat niet de bedoeling was.'
  if (naam === 'InvalidStateError') return 'Deze passkey is al aan je account gekoppeld.'
  if (naam === 'SecurityError') return 'Passkeys werken alleen op het eigen adres van deze site, over https.'
  return fout instanceof Error && fout.message ? fout.message : 'De passkey kon niet worden gebruikt.'
}

/** Maakt een nieuwe passkey; geeft het antwoord voor de api. */
export async function maakPasskey(opties: Opties): Promise<Record<string, unknown>> {
  const gebruiker = opties.user as { id: string; name: string; displayName: string }
  const c = await navigator.credentials.create({
    publicKey: {
      ...(opties as unknown as PublicKeyCredentialCreationOptions),
      challenge: naarBytes(opties.challenge),
      user: { ...gebruiker, id: naarBytes(gebruiker.id) },
      excludeCredentials: verwijzingen(opties.excludeCredentials),
    },
  }) as PublicKeyCredential | null
  if (!c) throw new Error('Er is geen passkey gemaakt.')
  const r = c.response as AuthenticatorAttestationResponse
  return {
    id: c.id,
    rawId: naarTekst(c.rawId),
    type: c.type,
    clientExtensionResults: c.getClientExtensionResults(),
    authenticatorAttachment: c.authenticatorAttachment ?? undefined,
    response: {
      clientDataJSON: naarTekst(r.clientDataJSON),
      attestationObject: naarTekst(r.attestationObject),
      transports: typeof r.getTransports === 'function' ? r.getTransports() : [],
    },
  }
}

/** Meldt aan met een passkey; geeft het antwoord voor de api. */
export async function gebruikPasskey(opties: Opties): Promise<Record<string, unknown>> {
  const c = await navigator.credentials.get({
    publicKey: {
      ...(opties as unknown as PublicKeyCredentialRequestOptions),
      challenge: naarBytes(opties.challenge),
      allowCredentials: verwijzingen(opties.allowCredentials),
    },
  }) as PublicKeyCredential | null
  if (!c) throw new Error('Er is geen passkey gekozen.')
  const r = c.response as AuthenticatorAssertionResponse
  return {
    id: c.id,
    rawId: naarTekst(c.rawId),
    type: c.type,
    clientExtensionResults: c.getClientExtensionResults(),
    authenticatorAttachment: c.authenticatorAttachment ?? undefined,
    response: {
      clientDataJSON: naarTekst(r.clientDataJSON),
      authenticatorData: naarTekst(r.authenticatorData),
      signature: naarTekst(r.signature),
      userHandle: naarTekst(r.userHandle),
    },
  }
}
