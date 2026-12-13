// Het opstarten van de api: instellingen toetsen, wachten op de database,
// migreren, de gemeenten uit de openbare data overnemen, en dan pas luisteren.
//
// Bij elke fout in die keten stopt het proces (exit 1). Compose herstart de
// container dan in een zichtbare lus, en nginx houdt het campagnedeel intussen
// dicht (503): liever even dicht dan halfopen.

import { maakPool, ontbrekendeDbWaarden, dbMelding } from './lib.mjs';
import { wachtOp } from './tempolib.mjs';
import { migreer } from './migraties.mjs';
import { maakKluis, SLEUTEL_MIN } from './sleutellib.mjs';
import { maakMail } from './maillib.mjs';
import { maakRegister } from './registerlib.mjs';
import { maakApp, leesConfig } from './app.mjs';

function stop(melding) {
  console.error(`[api] ${melding}`);
  process.exit(1);
}

const ontbreekt = ontbrekendeDbWaarden();
if (ontbreekt.length) stop(dbMelding(ontbreekt));

let config;
try { config = leesConfig(); } catch (e) { stop(e.message); }

const kluis = maakKluis(process.env.SLEUTEL_SECRET);
if (!kluis.bruikbaar) {
  stop(`SLEUTEL_SECRET ontbreekt of is korter dan ${SLEUTEL_MIN} tekens. `
    + 'Daarmee worden de geheimen van de tweede stap versleuteld; maak er een met: openssl rand -base64 48');
}

const register = maakRegister(process.env.DATA_MAP || '/data');
let server;
let db;

try {
  db = await maakPool();
  await wachtOp(() => db.query('SELECT 1'));
  await migreer(db);
  const aantal = await register.synchroniseer(db);
  console.log(`register: ${aantal} gemeenten uit de openbare data`);

  const mail = await maakMail();
  if (!mail.ingesteld) console.warn('Mail is niet ingesteld (SMTP_HOST): uitnodigen kan alleen met scripts/gebruiker.mjs.');
  if (mail.proefmap) console.warn(`MAIL_PROEFMAP is gezet: mail wordt niet verstuurd maar geschreven naar ${mail.proefmap}.`);

  const app = maakApp({ db, mail, register, kluis, config });
  const poort = Number(process.env.PORT || 3000);
  server = app.listen(poort, () => console.log(`api luistert op :${poort} voor ${config.basisUrl}`));

  // Dagelijks: de bewaartermijn van het logboek, verlopen links, en gemeenten
  // die de pijplijn er intussen bij heeft gezet.
  const dagelijks = async () => {
    await app.context.audit.ruimOp();
    await db.query('DELETE FROM toegangstokens WHERE verloopt < NOW() - INTERVAL 1 DAY').catch(() => {});
    await register.synchroniseer(db).catch((e) => console.error('register bijwerken mislukt:', e.message));
  };
  setInterval(dagelijks, 24 * 60 * 60_000).unref();
} catch (e) {
  console.error('[api] opstarten mislukt; de api stopt bewust:', e);
  process.exit(1);
}

// Netjes stoppen bij `docker compose down`: lopende verzoeken afmaken.
for (const signaal of ['SIGTERM', 'SIGINT']) {
  process.on(signaal, () => {
    console.log(`${signaal}: de api stopt`);
    server?.close(() => { db?.end().finally(() => process.exit(0)); });
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
