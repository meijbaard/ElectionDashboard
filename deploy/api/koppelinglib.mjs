// Alle queries op de tabel `koppelingen`, en nergens anders.
//
// WAAROM EEN EIGEN BESTAND
//   Een koppeling zegt wie bij welke gemeente en partij hoort. Een query die
//   het gemeentefilter vergeet, laat de ene gemeente de mensen van de andere
//   zien. Daarom staan ze hier bij elkaar, en bewaakt grens.test.mjs twee
//   dingen: geen ander bestand noemt deze tabel in SQL, en elke query hier
//   filtert op gemeente_id, of draagt het merk `eigen:` met de reden waarom
//   hij dat niet doet (het gaat dan om de koppelingen van één account, voor
//   dat account zelf of voor de platformbeheerder).
//
// In de database is partij '' "alle partijen"; daarbuiten is dat null.

const naarBuiten = (rij) => ({ ...rij, partij: rij.partij === '' ? null : rij.partij });
const naarBinnen = (partij) => partij ?? '';

/** De koppelingen van één account: waar mag het bij? */
export async function koppelingenVan(db, gebruikerId) {
  const rijen = await db.query(
    `/* eigen: de koppelingen van één account, voor dat account zelf */
     SELECT k.id, g.slug AS gemeente, g.naam AS gemeenteNaam, k.partij, k.rol
       FROM koppelingen k JOIN gemeenten g ON g.id = k.gemeente_id
      WHERE k.gebruiker_id = ?
      ORDER BY g.naam, k.partij`, [gebruikerId]);
  return rijen.map(naarBuiten);
}

/** Iedereen met een koppeling in deze gemeente. Wat de vrager daarvan mag
 *  zien, bepaalt de route met zichtbaarVoorBeheerder (toegangslib.mjs). */
export async function mensenIn(db, gemeenteId) {
  const rijen = await db.query(
    `SELECT k.id, k.partij, k.rol, k.aangemaakt,
            u.id AS gebruikerId, u.naam, u.email, u.actief, u.laatst_ingelogd AS laatstIngelogd,
            (u.wachtwoord_hash IS NOT NULL) AS aangenomen
       FROM koppelingen k JOIN gebruikers u ON u.id = k.gebruiker_id
      WHERE k.gemeente_id = ?
      ORDER BY k.partij, u.naam`, [gemeenteId]);
  return rijen.map((r) => naarBuiten({ ...r, actief: Boolean(r.actief), aangenomen: Boolean(r.aangenomen) }));
}

/** Eén koppeling, alleen als hij in deze gemeente zit: het id uit het adres
 *  mag niet naar een koppeling van een andere gemeente wijzen. */
export async function koppelingIn(db, gemeenteId, koppelingId) {
  const [rij] = await db.query(
    `SELECT k.id, k.gebruiker_id AS gebruikerId, k.partij, k.rol, u.email, u.naam,
            (u.wachtwoord_hash IS NOT NULL) AS aangenomen
       FROM koppelingen k JOIN gebruikers u ON u.id = k.gebruiker_id
      WHERE k.gemeente_id = ? AND k.id = ?`, [gemeenteId, koppelingId]);
  return rij ? naarBuiten({ ...rij, aangenomen: Boolean(rij.aangenomen) }) : null;
}

/** Voegt een koppeling toe. Geeft false als precies deze (account, gemeente,
 *  partij) al bestond; de rol van de bestaande blijft dan zoals hij was. */
export async function voegKoppelingToe(db, { gebruikerId, gemeenteId, partij, rol, door }) {
  try {
    await db.query(
      `INSERT INTO koppelingen (gebruiker_id, gemeente_id, partij, rol, toegekend_door)
       VALUES (?, ?, ?, ?, ?)`,
      [gebruikerId, gemeenteId, naarBinnen(partij), rol, door ?? null]);
    return true;
  } catch (e) {
    if (e?.errno === 1062) return false;        // bestaat al (de UNIQUE-sleutel)
    throw e;
  }
}

export async function verwijderKoppeling(db, gemeenteId, koppelingId) {
  const r = await db.query('DELETE FROM koppelingen WHERE gemeente_id = ? AND id = ?', [gemeenteId, koppelingId]);
  return Number(r.affectedRows) === 1;
}

/** Wijzigt de rol van een bestaande koppeling in deze gemeente. */
export async function zetRol(db, gemeenteId, koppelingId, rol) {
  const r = await db.query('UPDATE koppelingen SET rol = ? WHERE gemeente_id = ? AND id = ?', [rol, gemeenteId, koppelingId]);
  return Number(r.affectedRows) === 1;
}
