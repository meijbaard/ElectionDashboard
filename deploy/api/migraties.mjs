// Migratierunner: draait bij het opstarten van de api elk bestand uit
// migrations/ dat nog niet in schema_migraties staat, op volgorde van nummer.
// `docker compose up --build` is de uitrol, dus dit gebeurt onbeheerd.
//
// Een migratiebestand exporteert `omschrijving` en `run({ db, kolomBestaat,
// tabelBestaat })`. Bestandsnaam = id: 001_naam.mjs.
//
// Richtlijn voor migraties met meer dan één statement: geef elk statement zijn
// eigen bestaat-al-controle. DDL is in MariaDB niet transactioneel: faalt
// statement 3 van 4, dan is de migratie half toegepast. De api stopt daar hard
// op (server.mjs), en het herstel is alleen veilig als de herstart precies de
// ontbrekende statements opnieuw probeert.

import { readdir } from 'node:fs/promises';

export async function migreer(db, { log = console.log, map = new URL('./migrations/', import.meta.url) } = {}) {
  const kolomBestaat = async (tabel, kolom) => {
    const [rij] = await db.query(
      `SELECT COUNT(*) n FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`, [tabel, kolom]);
    return Number(rij.n) > 0;
  };
  const tabelBestaat = async (tabel) => {
    const [rij] = await db.query(
      `SELECT COUNT(*) n FROM information_schema.tables
        WHERE table_schema = DATABASE() AND table_name = ?`, [tabel]);
    return Number(rij.n) > 0;
  };

  await db.query(
    `CREATE TABLE IF NOT EXISTS schema_migraties (
       id         VARCHAR(190) NOT NULL PRIMARY KEY,
       uitgevoerd TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  const klaar = new Set((await db.query('SELECT id FROM schema_migraties')).map((r) => r.id));

  const bestanden = (await readdir(map)).filter((n) => /^\d{3}_.+\.mjs$/.test(n)).sort();
  const openstaand = bestanden
    .map((naam) => ({ naam, id: naam.replace(/\.mjs$/, '') }))
    .filter((m) => !klaar.has(m.id));

  // Eerst alles inladen en op vorm controleren, dan pas uitvoeren: een bestand
  // met een verkeerde export mag niet halverwege de reeks struikelen.
  const geladen = [];
  for (const { naam, id } of openstaand) {
    const migratie = await import(new URL(naam, map));
    if (typeof migratie.run !== 'function') {
      throw new Error(`${naam} exporteert geen run(). Er is niets toegepast.`);
    }
    geladen.push({ id, migratie });
  }
  for (const { id, migratie } of geladen) {
    log(`migratie ${id}: ${migratie.omschrijving}`);
    await migratie.run({ db, kolomBestaat, tabelBestaat });
    await db.query('INSERT INTO schema_migraties (id) VALUES (?)', [id]);
  }
  return geladen.map((m) => m.id);
}
