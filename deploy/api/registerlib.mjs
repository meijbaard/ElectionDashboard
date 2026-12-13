// Welke gemeenten en partijen bestaan er? Dat staat niet in de database maar
// in de openbare data die de pijplijn schrijft (data/index.json en de
// manifesten). De api leest die map alleen-lezen en houdt er twee dingen mee
// bij: de tabel `gemeenten` (een vaste sleutel voor koppelingen), en de lijst
// van partijen waarvoor een uitnodiging mag worden gemaakt.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeel } from './toegangslib.mjs';

const VERS_MS = 60_000;

/** De partijen waarvoor de pijplijn een campagnedeel maakt: een eigen lijst bij
 *  de laatste raadsverkiezing. Dezelfde regel als partijenMetDashboard in de
 *  schil (app/src/stores/sessie.ts) en kies_verkiezingen in pijplijn/kansen.py. */
export function partijenMetCampagnedeel(manifest) {
  const raad = (manifest?.verkiezingen ?? []).filter((v) => v.soort === 'GR');
  const laatste = raad[raad.length - 1]?.id;
  if (!laatste) return [];
  return (manifest.partijen ?? [])
    .filter((p) => isDeel(p.id) && p.lijsten?.[laatste] && !p.lijsten[laatste].via)
    .map((p) => ({ id: p.id, naam: String(p.naam ?? p.id) }));
}

export function maakRegister(dataMap, { nu = () => Date.now(), lees = readFile } = {}) {
  let stand = { tijd: -Infinity, gemeenten: [] };
  const partijenStand = new Map();     // slug → { tijd, partijen }

  async function leesJson(...delen) {
    return JSON.parse(await lees(path.join(dataMap, ...delen), 'utf8'));
  }

  /** Alle gemeenten uit de openbare data: [{ code, slug, naam }]. Bij een
   *  leesfout blijft de vorige stand gelden: een pijplijn die net schrijft mag
   *  de api niet zonder gemeenten zetten. */
  async function gemeenten() {
    if (nu() - stand.tijd < VERS_MS) return stand.gemeenten;
    try {
      const index = await leesJson('index.json');
      const lijst = (index.gemeenten ?? [])
        .filter((g) => /^GM\d{4}$/.test(g.code) && isDeel(g.slug) && typeof g.naam === 'string')
        .map((g) => ({ code: g.code, slug: g.slug, naam: g.naam.slice(0, 120) }));
      stand = { tijd: nu(), gemeenten: lijst };
    } catch (e) {
      if (stand.tijd === -Infinity) throw new Error(`De openbare data is niet te lezen (${dataMap}/index.json): ${e.message}`);
      console.error('register: index.json niet te lezen, de vorige stand blijft gelden:', e.message);
      stand = { ...stand, tijd: nu() };
    }
    return stand.gemeenten;
  }

  async function partijenVan(slug) {
    if (!isDeel(slug)) return [];
    const vorige = partijenStand.get(slug);
    if (vorige && nu() - vorige.tijd < VERS_MS) return vorige.partijen;
    let partijen = vorige?.partijen ?? [];
    try { partijen = partijenMetCampagnedeel(await leesJson('gemeenten', slug, 'manifest.json')); }
    catch (e) { console.error(`register: manifest van ${slug} niet te lezen:`, e.message); }
    partijenStand.set(slug, { tijd: nu(), partijen });
    return partijen;
  }

  /** Zet de gemeenten uit de data in de tabel. Voegt toe en werkt naam en slug
   *  bij; verwijdert nooit, want er kunnen koppelingen aan hangen. */
  async function synchroniseer(db) {
    const lijst = await gemeenten();
    for (const g of lijst) {
      await db.query(
        `INSERT INTO gemeenten (code, slug, naam) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE slug = VALUES(slug), naam = VALUES(naam)`, [g.code, g.slug, g.naam]);
    }
    return lijst.length;
  }

  return { gemeenten, partijenVan, synchroniseer };
}

/** De rij uit de tabel `gemeenten` bij een slug uit een adres, of null. */
export async function gemeenteBijSlug(db, slug) {
  if (!isDeel(slug)) return null;
  const [rij] = await db.query('SELECT id, code, slug, naam FROM gemeenten WHERE slug = ?', [slug]);
  return rij ?? null;
}
