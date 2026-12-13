// Wat elk aanmeldpad en de pagina Account delen: de tweede factor
// controleren en vastleggen, en de sessie maken. Eén versie van elke controle:
// twee kopieën gaan vroeg of laat verschillen, en dan is de zwakste de echte.

import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import QRCode from 'qrcode';
import {
  nieuwToken, sha256, totpStap, nieuwTotpGeheim, otpauthUrl,
  nieuweBackupCodes, normaliseerBackupCode,
} from './lib.mjs';
import { SESSIE_MAX_DAGEN, SESSIE_INACTIEF_UREN, cookieRegel } from './sessielib.mjs';

/** Een fout die de bezoeker mag lezen. Al het andere wordt "Serverfout". */
export function fout(status, tekst) {
  const e = new Error(tekst);
  e.status = status;
  e.zichtbaar = true;
  return e;
}

/** Maakt van een async route een gewone: een afgewezen belofte gaat naar de
 *  foutafhandeling in plaats van het proces te laten struikelen. */
export const netjes = (route) => (req, res, next) => { route(req, res, next).catch(next); };

const leesCodes = (tekst) => {
  try { const lijst = JSON.parse(tekst ?? '[]'); return Array.isArray(lijst) ? lijst : []; }
  catch { return []; }
};

/** Welke tweede factoren heeft dit account? */
export async function factorenVan(c, gebruikerId) {
  const [g] = await c.db.query('SELECT totp_geheim, backup_codes FROM gebruikers WHERE id = ?', [gebruikerId]);
  const [pk] = await c.db.query('SELECT COUNT(*) n FROM passkeys WHERE gebruiker_id = ?', [gebruikerId]);
  return {
    totp: Boolean(g?.totp_geheim),
    passkeys: Number(pk?.n ?? 0),
    backupCodes: leesCodes(g?.backup_codes).length,
  };
}

/** Klopt deze code? TOTP uit de app, of een eenmalige backup-code (die bij een
 *  treffer is verbruikt). 'totp' of 'backupcode' bij een treffer, false bij een
 *  verkeerde code, null als het account niet (meer) actief is. */
export async function controleerCode(c, gebruikerId, code) {
  const [g] = await c.db.query(
    'SELECT totp_geheim, backup_codes FROM gebruikers WHERE id = ? AND actief = 1', [gebruikerId]);
  if (!g) return null;

  const geheim = g.totp_geheim ? c.kluis.ontsleutel(g.totp_geheim) : null;
  const stap = geheim ? totpStap(geheim, code) : null;
  // Een code uit een tijdvak dat dit account al gebruikte, telt als fout.
  if (stap !== null && c.replay.gebruik(Number(gebruikerId), stap)) return 'totp';

  const hashes = leesCodes(g.backup_codes);
  const hash = sha256(normaliseerBackupCode(code));
  if (hashes.includes(hash)) {
    // Verbruiken met de oude lijst in de WHERE: van twee gelijktijdige
    // verzoeken met dezelfde code wint er één.
    const r = await c.db.query(
      'UPDATE gebruikers SET backup_codes = ? WHERE id = ? AND backup_codes = ?',
      [JSON.stringify(hashes.filter((h) => h !== hash)), gebruikerId, g.backup_codes]);
    if (Number(r.affectedRows) === 1) return 'backupcode';
  }
  return false;
}

/** Nieuwe backup-codes: de hashes in de database, de codes zelf één keer terug. */
export async function zetBackupCodes(c, gebruikerId) {
  const codes = nieuweBackupCodes();
  await c.db.query('UPDATE gebruikers SET backup_codes = ? WHERE id = ?',
    [JSON.stringify(codes.map((code) => sha256(normaliseerBackupCode(code)))), gebruikerId]);
  return codes;
}

export async function wisSessies(c, gebruikerId, behalveHash = null) {
  if (behalveHash) {
    await c.db.query('DELETE FROM sessies WHERE gebruiker_id = ? AND token_hash <> ?', [gebruikerId, behalveHash]);
  } else {
    await c.db.query('DELETE FROM sessies WHERE gebruiker_id = ?', [gebruikerId]);
  }
}

/** Het enige punt waar sessies ontstaan: elk aanmeldpad komt hier langs. */
export async function maakSessie(c, req, res, gebruikerId, methode) {
  const [g] = await c.db.query('SELECT id, naam FROM gebruikers WHERE id = ? AND actief = 1', [gebruikerId]);
  if (!g) throw fout(401, 'Verlopen; log opnieuw in.');
  const token = nieuwToken();
  await c.db.query(
    'INSERT INTO sessies (token_hash, gebruiker_id, verloopt) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))',
    [sha256(token), gebruikerId, SESSIE_MAX_DAGEN]);
  await c.db.query(
    `DELETE FROM sessies WHERE verloopt < NOW() OR laatst_actief < NOW() - INTERVAL ${SESSIE_INACTIEF_UREN} HOUR`);
  await c.db.query('UPDATE gebruikers SET laatst_ingelogd = NOW() WHERE id = ?', [gebruikerId]);
  res.setHeader('Set-Cookie', cookieRegel(token, c.config.cookieVeilig));
  await c.audit.noteer(req, 'auth.login_gelukt', null, { methode }, { gebruikerId });
  return { ok: true, naam: g.naam };
}

// ─── TOTP INSTELLEN ──────────────────────────────────────────────────────────

/** Een nieuw geheim met de QR-code voor de app. Het geheim wordt pas
 *  opgeslagen als de eerste code klopt (totpBewaar): anders staat er een
 *  tweede factor aan die de gebruiker nooit in zijn app heeft gekregen. */
export async function totpVoorstel(c, email) {
  const geheim = nieuwTotpGeheim();
  const url = otpauthUrl(geheim, email, c.config.product);
  const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  return { geheim, otpauth: url, qr: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` };
}

export async function totpBewaar(c, gebruikerId, geheim, code) {
  const stap = totpStap(geheim, code);
  if (stap === null) return false;
  c.replay.gebruik(Number(gebruikerId), stap);
  await c.db.query('UPDATE gebruikers SET totp_geheim = ? WHERE id = ?', [c.kluis.versleutel(geheim), gebruikerId]);
  return true;
}

// ─── PASSKEYS ────────────────────────────────────────────────────────────────

const transportLijst = (tekst) => (tekst ? String(tekst).split(',').filter(Boolean) : undefined);

export async function passkeyRegistratieOpties(c, gebruiker) {
  const eigen = await c.db.query('SELECT credential_id, transports FROM passkeys WHERE gebruiker_id = ?', [gebruiker.id]);
  return generateRegistrationOptions({
    rpName: c.config.product,
    rpID: c.config.rpId,
    userName: gebruiker.email,
    userDisplayName: gebruiker.naam,
    // Een vaste, nietszeggende gebruikershandle: het account-id, geen adres.
    userID: new TextEncoder().encode(`gebruiker-${gebruiker.id}`),
    attestationType: 'none',
    excludeCredentials: eigen.map((p) => ({ id: p.credential_id, transports: transportLijst(p.transports) })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
}

/** Controleert het antwoord van de browser en legt de passkey vast. */
export async function passkeyBewaar(c, gebruikerId, uitdaging, antwoord, naam) {
  let verificatie;
  try {
    verificatie = await verifyRegistrationResponse({
      response: antwoord,
      expectedChallenge: uitdaging,
      expectedOrigin: c.config.origin,
      expectedRPID: c.config.rpId,
      requireUserVerification: false,
    });
  } catch { throw fout(400, 'De passkey is niet geaccepteerd; probeer het opnieuw.'); }
  if (!verificatie.verified) throw fout(400, 'De passkey is niet geaccepteerd; probeer het opnieuw.');
  const { credential } = verificatie.registrationInfo;
  const transports = Array.isArray(antwoord?.response?.transports) ? antwoord.response.transports : (credential.transports ?? []);
  try {
    await c.db.query(
      'INSERT INTO passkeys (gebruiker_id, credential_id, public_key, teller, transports, naam) VALUES (?, ?, ?, ?, ?, ?)',
      [gebruikerId, credential.id, Buffer.from(credential.publicKey), credential.counter ?? 0,
        transports.filter((t) => /^[a-z-]{1,20}$/.test(t)).join(',').slice(0, 190) || null,
        naam]);
  } catch (e) {
    if (e?.errno === 1062) throw fout(409, 'Deze passkey is al geregistreerd.');
    throw e;
  }
}

/** Opties om met een passkey aan te melden. Met `gebruikerId`: alleen de
 *  passkeys van dat account (tweede stap na het wachtwoord). Zonder: de
 *  authenticator weet zelf wie je bent, en dan is de passkey de enige stap;
 *  daarom is verificatie van de gebruiker (vinger, gezicht, pincode) dan
 *  verplicht. */
export async function passkeyAanmeldOpties(c, gebruikerId = null) {
  if (gebruikerId == null) {
    return generateAuthenticationOptions({ rpID: c.config.rpId, userVerification: 'required' });
  }
  const eigen = await c.db.query('SELECT credential_id, transports FROM passkeys WHERE gebruiker_id = ?', [gebruikerId]);
  return generateAuthenticationOptions({
    rpID: c.config.rpId,
    userVerification: 'preferred',
    allowCredentials: eigen.map((p) => ({ id: p.credential_id, transports: transportLijst(p.transports) })),
  });
}

/** Controleert een aanmelding met een passkey. Geeft het account-id, of null.
 *  `vereistGebruikerId`: de passkey moet van dit account zijn (tweede stap). */
export async function passkeyControleer(c, uitdaging, antwoord, vereistGebruikerId = null) {
  const id = typeof antwoord?.id === 'string' ? antwoord.id : '';
  const [pk] = await c.db.query(
    `SELECT p.id, p.gebruiker_id, p.credential_id, p.public_key, p.teller, p.transports
       FROM passkeys p JOIN gebruikers g ON g.id = p.gebruiker_id
      WHERE p.credential_id = ? AND g.actief = 1`, [id]);
  if (!pk) return null;
  if (vereistGebruikerId != null && pk.gebruiker_id !== vereistGebruikerId) return null;
  let verificatie;
  try {
    verificatie = await verifyAuthenticationResponse({
      response: antwoord,
      expectedChallenge: uitdaging,
      expectedOrigin: c.config.origin,
      expectedRPID: c.config.rpId,
      requireUserVerification: vereistGebruikerId == null,
      credential: {
        id: pk.credential_id,
        publicKey: new Uint8Array(pk.public_key),
        counter: Number(pk.teller),
        transports: transportLijst(pk.transports),
      },
    });
  } catch { return null; }
  if (!verificatie.verified) return null;
  await c.db.query('UPDATE passkeys SET teller = ?, laatst_gebruikt = NOW() WHERE id = ?',
    [verificatie.authenticationInfo?.newCounter ?? pk.teller, pk.id]);
  return pk.gebruiker_id;
}

// ─── UITNODIGING EN RESET ────────────────────────────────────────────────────

export const UITNODIGING_DAGEN = 7;
export const RESET_MINUTEN = 60;

/** Maakt een eenmalige link om een wachtwoord te kiezen. Oudere, ongebruikte
 *  links met hetzelfde doel vervallen: er is er altijd maar één geldig. */
export async function maakToegangslink(c, gebruikerId, doel) {
  const token = nieuwToken();
  await c.db.query('DELETE FROM toegangstokens WHERE gebruiker_id = ? AND doel = ?', [gebruikerId, doel]);
  await c.db.query(
    `INSERT INTO toegangstokens (token_hash, gebruiker_id, doel, verloopt)
     VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
    [sha256(token), gebruikerId, doel, doel === 'uitnodiging' ? UITNODIGING_DAGEN * 24 * 60 : RESET_MINUTEN]);
  // In het fragment (#), niet in de query: het token komt dan niet in het
  // toegangslog van de server of in een Referer-kop terecht.
  return `${c.config.basisUrl}/login#${doel}=${token}`;
}

/** Het geldige token met zijn account, of null. */
export async function leesToegangstoken(c, token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const [rij] = await c.db.query(
    `SELECT t.token_hash, t.doel, g.id AS gebruikerId, g.naam, g.email
       FROM toegangstokens t JOIN gebruikers g ON g.id = t.gebruiker_id
      WHERE t.token_hash = ? AND t.gebruikt_op IS NULL AND t.verloopt > NOW() AND g.actief = 1`,
    [sha256(token)]);
  return rij ?? null;
}
