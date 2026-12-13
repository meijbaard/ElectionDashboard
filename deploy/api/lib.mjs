// Gedeeld tussen de api en de beheerscripts: de databasepool en de hulpjes
// voor wachtwoorden, tokens, TOTP en backup-codes. Naar het voorbeeld van
// Begrotingsblik; alles wat bij één route hoort, staat bij die route.

import crypto from 'node:crypto';

// ─── DATABASE ────────────────────────────────────────────────────────────────
// Naam en gebruiker zijn verplicht en hebben geen standaard: een vergeten regel
// in .env mag niet stil naar een andere database wijzen.

/** De namen van de verplichte databasewaarden die leeg zijn of ontbreken. */
export function ontbrekendeDbWaarden(omgeving = process.env) {
  return ['DB_NAME', 'DB_USER'].filter((naam) => !String(omgeving[naam] ?? '').trim());
}

export function dbMelding(ontbreekt) {
  return `${ontbreekt.join(' en ')} ${ontbreekt.length > 1 ? 'ontbreken' : 'ontbreekt'} in de omgeving (deploy/.env).`;
}

/** Maakt de pool. De driver wordt pas hier geladen, zodat toetsen zonder
 *  database de rest van de api kunnen importeren. */
export async function maakPool(omgeving = process.env) {
  const ontbreekt = ontbrekendeDbWaarden(omgeving);
  if (ontbreekt.length) throw new Error(dbMelding(ontbreekt));
  const mariadb = (await import('mariadb')).default;
  return mariadb.createPool({
    host: omgeving.DB_HOST || 'db',
    port: Number(omgeving.DB_PORT || 3306),
    database: omgeving.DB_NAME.trim(),
    user: omgeving.DB_USER.trim(),
    password: omgeving.DB_PASSWORD,
    connectionLimit: 5,
    acquireTimeout: 15000,
    // Datums als tekst: geen Date-objecten die van tijdzone verschuiven.
    dateStrings: true,
    // COUNT(*) en id's als gewoon getal in plaats van BigInt.
    bigIntAsNumber: true,
    insertIdAsNumber: true,
  });
}

// ─── WACHTWOORDEN ────────────────────────────────────────────────────────────
// argon2id. Ook deze module wordt pas bij gebruik geladen: het is een native
// module, en de pure toetsen hebben hem niet nodig.
let argon2 = null;
async function laadArgon2() {
  argon2 ??= (await import('argon2')).default;
  return argon2;
}

export const WACHTWOORD_MIN = 12;
export const WACHTWOORD_MAX = 200;

/** Waarom dit wachtwoord niet mag, of null als het mag. Lengte boven regels
 *  over tekens: een lange zin is sterker dan "W8chtw00rd!". */
export function wachtwoordBezwaar(wachtwoord, email = '') {
  if (typeof wachtwoord !== 'string' || wachtwoord.length < WACHTWOORD_MIN) {
    return `Kies een wachtwoord van minstens ${WACHTWOORD_MIN} tekens.`;
  }
  if (wachtwoord.length > WACHTWOORD_MAX) return `Een wachtwoord is hooguit ${WACHTWOORD_MAX} tekens.`;
  if (email && wachtwoord.toLowerCase().includes(String(email).toLowerCase().split('@')[0]) && String(email).split('@')[0].length >= 4) {
    return 'Gebruik niet je e-mailadres in je wachtwoord.';
  }
  if (new Set(wachtwoord).size < 5) return 'Dit wachtwoord bestaat uit te weinig verschillende tekens.';
  return null;
}

export async function hashWachtwoord(wachtwoord) {
  const a = await laadArgon2();
  return a.hash(wachtwoord, { type: a.argon2id });
}

export async function controleerWachtwoord(hash, wachtwoord) {
  if (typeof hash !== 'string' || !hash.startsWith('$argon2') || typeof wachtwoord !== 'string') return false;
  try { return await (await laadArgon2()).verify(hash, wachtwoord); }
  catch { return false; }
}

// ─── TOKENS ──────────────────────────────────────────────────────────────────
// De bezoeker krijgt het echte token, de database alleen de SHA-256-hash.
// Opzoeken = de hash van wat er wordt aangeboden. Een gelekte database levert
// zo geen bruikbare sessies of uitnodigingen op.
export const nieuwToken = () => crypto.randomBytes(32).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// ─── TOTP (RFC 6238) ─────────────────────────────────────────────────────────
// Zelf geschreven in plaats van een afhankelijkheid: het is HMAC-SHA1 over een
// tijdteller, en de RFC geeft toetsvectoren (lib.test.mjs). Authenticator-apps
// verwachten een base32-geheim, tijdvakken van 30 seconden en 6 cijfers.

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf) {
  let bits = 0, waarde = 0, uit = '';
  for (const byte of buf) {
    waarde = (waarde << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      uit += BASE32[(waarde >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) uit += BASE32[(waarde << (5 - bits)) & 31];
  return uit;
}

export function base32Decode(tekst) {
  let bits = 0, waarde = 0;
  const uit = [];
  for (const teken of String(tekst).toUpperCase().replace(/=+$/, '')) {
    const i = BASE32.indexOf(teken);
    if (i === -1) continue;               // spaties en streepjes uit apps negeren
    waarde = (waarde << 5) | i;
    bits += 5;
    if (bits >= 8) {
      uit.push((waarde >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(uit);
}

export const nieuwTotpGeheim = () => base32Encode(crypto.randomBytes(20));

function hotp(geheim, teller) {
  const boodschap = Buffer.alloc(8);
  boodschap.writeBigUInt64BE(BigInt(teller));
  const mac = crypto.createHmac('sha1', geheim).update(boodschap).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const code = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(code % 1_000_000).padStart(6, '0');
}

export function totpCode(geheimBase32, opTijd = Date.now()) {
  return hotp(base32Decode(geheimBase32), Math.floor(opTijd / 1000 / 30));
}

/** Het tijdvak waarin deze code geldt, of null. Eén vak ervoor en erna tellen
 *  mee voor klokverschil tussen telefoon en server. Het vak komt terug (en
 *  niet alleen ja of nee) omdat de aanroeper moet onthouden welk vak al is
 *  gebruikt: zie de replay-wacht in sessielib.mjs. */
export function totpStap(geheimBase32, code, opTijd = Date.now()) {
  const invoer = String(code ?? '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(invoer)) return null;
  const geheim = base32Decode(geheimBase32);
  const nu = Math.floor(opTijd / 1000 / 30);
  for (const stap of [0, -1, 1]) {
    if (crypto.timingSafeEqual(Buffer.from(hotp(geheim, nu + stap)), Buffer.from(invoer))) return nu + stap;
  }
  return null;
}

/** De otpauth-URL die een authenticator-app uit de QR-code leest. */
export function otpauthUrl(geheim, account, uitgever) {
  const label = encodeURIComponent(`${uitgever}:${account}`);
  return `otpauth://totp/${label}?secret=${geheim}&issuer=${encodeURIComponent(uitgever)}&algorithm=SHA1&digits=6&period=30`;
}

// ─── BACKUP-CODES ────────────────────────────────────────────────────────────
// Tien stuks, één keer getoond, opgeslagen als hash. Vorm XXXX-XXXX zonder
// tekens die op elkaar lijken (0/O, 1/I/L).
const CODE_TEKENS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function nieuweBackupCodes(aantal = 10) {
  return Array.from({ length: aantal }, () => {
    // randomInt in plaats van byte % lengte: 256 is geen veelvoud van 31, dus
    // de rest zou de eerste tekens iets vaker kiezen.
    const t = Array.from({ length: 8 }, () => CODE_TEKENS[crypto.randomInt(CODE_TEKENS.length)]);
    return `${t.slice(0, 4).join('')}-${t.slice(4).join('')}`;
  });
}

export const normaliseerBackupCode = (code) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ─── INVOER ──────────────────────────────────────────────────────────────────

/** Een e-mailadres in de vorm waarin het wordt opgeslagen en vergeleken, of
 *  null als het er geen is. Bewust een eenvoudige vormtoets: of het adres
 *  bestaat, blijkt uit de uitnodiging die er wel of niet aankomt. */
export function normaliseerEmail(invoer) {
  const email = String(invoer ?? '').trim().toLowerCase();
  if (email.length > 190 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z0-9-]{2,}$/.test(email)) return null;
  return email;
}

/** Een naam zoals hij getoond wordt: zonder stuurtekens, begrensd in lengte. */
export function nettNaam(invoer) {
  // eslint-disable-next-line no-control-regex
  // Eerst witruimte (ook tabs en regeleinden) naar één spatie, dan pas de
  // overige stuurtekens weg: andersom plakken woorden aan elkaar.
  const naam = String(invoer ?? '').replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
  return naam.length >= 2 && naam.length <= 120 ? naam : null;
}
