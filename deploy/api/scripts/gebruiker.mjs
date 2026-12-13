// Accounts beheren vanaf de server zelf, voor wat via de site niet kan of nog
// niet kan: de eerste beheerder aanmaken, en iemand weer binnenlaten als de
// mail niet werkt.
//
//   docker compose exec api node scripts/gebruiker.mjs beheerder <email> "<naam>"
//       Maakt een platformbeheerder (of maakt een bestaand account beheerder)
//       en toont een link om een wachtwoord te kiezen.
//   docker compose exec api node scripts/gebruiker.mjs link <email>
//       Een nieuwe link om een wachtwoord te kiezen; de tweede stap blijft.
//   docker compose exec api node scripts/gebruiker.mjs herstel <email>
//       Wist wachtwoord, tweede stap en sessies en toont een nieuwe link.
//   docker compose exec api node scripts/gebruiker.mjs lijst
//
// De link staat alleen in deze terminal. Geef hem door via een kanaal dat je
// vertrouwt; hij werkt één keer.

import { maakPool, normaliseerEmail, nettNaam } from '../lib.mjs';
import { migreer } from '../migraties.mjs';
import { leesConfig } from '../app.mjs';
import { maakToegangslink, UITNODIGING_DAGEN } from '../inlogkern.mjs';
import { koppelingenVan } from '../koppelinglib.mjs';

const [, , opdracht, ...rest] = process.argv;

function gebruik(melding) {
  if (melding) console.error(melding);
  console.error('Gebruik: gebruiker.mjs beheerder <email> "<naam>" | link <email> | herstel <email> | lijst');
  process.exit(2);
}

export async function voerUit(db, config, opdracht, rest, log = console.log) {
  const c = { db, config };
  const zoek = async (invoer) => {
    const email = normaliseerEmail(invoer);
    if (!email) throw new Error('Dat is geen e-mailadres.');
    const [g] = await db.query('SELECT id, naam, email, platformrol, actief FROM gebruikers WHERE email = ?', [email]);
    return { email, gebruiker: g ?? null };
  };
  const toonLink = async (gebruikerId) => {
    const link = await maakToegangslink(c, gebruikerId, 'uitnodiging');
    log(`Link om een wachtwoord te kiezen (${UITNODIGING_DAGEN} dagen geldig, werkt één keer):\n\n  ${link}\n`);
    return link;
  };

  if (opdracht === 'beheerder') {
    const { email, gebruiker } = await zoek(rest[0]);
    if (gebruiker) {
      await db.query("UPDATE gebruikers SET platformrol = 'admin', actief = 1 WHERE id = ?", [gebruiker.id]);
      log(`${gebruiker.email} is nu platformbeheerder.`);
      return null;
    }
    const naam = nettNaam(rest[1]);
    if (!naam) throw new Error('Geef ook een naam op, tussen aanhalingstekens.');
    const r = await db.query("INSERT INTO gebruikers (email, naam, platformrol) VALUES (?, ?, 'admin')", [email, naam]);
    log(`Platformbeheerder ${email} aangemaakt.`);
    return toonLink(Number(r.insertId));
  }

  if (opdracht === 'link' || opdracht === 'herstel') {
    const { gebruiker } = await zoek(rest[0]);
    if (!gebruiker) throw new Error('Er is geen account met dit adres.');
    if (opdracht === 'herstel') {
      await db.query('UPDATE gebruikers SET wachtwoord_hash = NULL, totp_geheim = NULL, backup_codes = NULL, actief = 1 WHERE id = ?', [gebruiker.id]);
      await db.query('DELETE FROM passkeys WHERE gebruiker_id = ?', [gebruiker.id]);
      await db.query('DELETE FROM sessies WHERE gebruiker_id = ?', [gebruiker.id]);
      await db.query(
        "INSERT INTO audit_log (gebruiker_id, actie, doel, details) VALUES (NULL, 'beheer.account_hersteld', ?, ?)",
        [`gebruiker:${gebruiker.id}`, JSON.stringify({ via: 'script' })]);
      log(`Wachtwoord, tweede stap en sessies van ${gebruiker.email} zijn gewist.`);
    }
    return toonLink(gebruiker.id);
  }

  if (opdracht === 'lijst') {
    for (const g of await db.query('SELECT id, naam, email, platformrol, actief, laatst_ingelogd FROM gebruikers ORDER BY naam')) {
      const toegang = (await koppelingenVan(db, g.id)).map((k) => `${k.gemeente}/${k.partij ?? '*'} (${k.rol})`).join(', ');
      log(`${g.actief ? ' ' : 'x'} ${g.email}  ${g.naam}  ${g.platformrol ?? ''}  ${toegang}  laatst: ${g.laatst_ingelogd ?? 'nooit'}`);
    }
    return null;
  }
  throw new Error(`Onbekende opdracht: ${opdracht ?? '(geen)'}`);
}

// Alleen uitvoeren als dit bestand zelf is gestart, niet als een toets het importeert.
if (import.meta.url === `file://${process.argv[1]}`) {
  if (!opdracht) gebruik();
  let db;
  try {
    db = await maakPool();
    await migreer(db, { log: () => {} });
    await voerUit(db, leesConfig(), opdracht, rest);
  } catch (e) {
    gebruik(e.message);
  } finally {
    await db?.end();
  }
}
