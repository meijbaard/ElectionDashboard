// Versleutelde opslag van het geheim achter de tweede factor (TOTP).
//
// Wie een dump of back-up van de database heeft, zou met een plat geheim de
// codes kunnen uitrekenen. Daarom AES-256-GCM, met een sleutel die alleen in
// .env leeft (SLEUTEL_SECRET). Dit is een nieuwe installatie zonder oude platte
// geheimen, dus er is geen terugval: zonder SLEUTEL_SECRET start de api niet
// (server.mjs), in plaats van stil minder veilig te zijn.

import crypto from 'node:crypto';

export const SLEUTEL_MIN = 32;

export function maakKluis(secret) {
  const bruikbaar = typeof secret === 'string' && secret.length >= SLEUTEL_MIN;
  // scrypt is bewust traag: één keer afleiden per proces, niet per aanroep.
  let sleutel = null;
  const afgeleid = () => (sleutel ??= crypto.scryptSync(secret, 'verkiezingsdashboard-totp', 32));

  return {
    bruikbaar,
    versleutel(tekst) {
      if (!bruikbaar) throw new Error(`SLEUTEL_SECRET ontbreekt of is korter dan ${SLEUTEL_MIN} tekens.`);
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', afgeleid(), iv);
      const data = Buffer.concat([cipher.update(tekst, 'utf8'), cipher.final()]);
      // iv:tag:data, alles base64, één veld in de database.
      return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join(':');
    },
    /** De tekst, of null bij een verkeerd secret of een beschadigde rij. */
    ontsleutel(opgeslagen) {
      if (!bruikbaar || typeof opgeslagen !== 'string') return null;
      try {
        const delen = opgeslagen.split(':');
        if (delen.length !== 3) return null;
        const [iv, tag, data] = delen.map((d) => Buffer.from(d, 'base64'));
        const decipher = crypto.createDecipheriv('aes-256-gcm', afgeleid(), iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}
