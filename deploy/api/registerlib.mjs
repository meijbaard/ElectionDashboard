// Welke gemeenten en partijen bestaan er? Dat staat niet in de database maar
// in de openbare data die de pijplijn schrijft (data/index.json en de
// manifesten). De api leest die map alleen-lezen en houdt er twee dingen mee
// bij: de tabel `gemeenten` (een vaste sleutel voor koppelingen), en per
// gemeente de partijen met een campagnedeel: voor die partijen mag een
// uitnodiging worden gemaakt, en daaruit volgt wie de kaart van een
// aangekondigde samenvoeging mag zien.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeel } from './toegangslib.mjs';

const VERS_MS = 60_000;

/** Maakt de pijplijn voor deze partij een campagnedeel (kansenkaart)? `raadId`
 *  is de laatste raadsverkiezing. Twee gevallen: een eigen lijst bij die
 *  verkiezing, of een aangekondigde samenvoeging (`vooruitblik`) waarvan de
 *  onderdelen toen nog apart meededen. Een combinatie die alleen als optelsom
 *  bestaat en niet samengaat, krijgt er geen.
 *
 *  Deze regel staat op drie plekken en moet overal gelijk zijn:
 *  heeft_campagnedeel in pijplijn/kansen.py, hier, en partijenMetDashboard in
 *  de schil (app/src/stores/sessie.ts). Loopt hij hier achter, dan weigert de
 *  poort een kaart die de pijplijn wel heeft gemaakt, of andersom. */
export function heeftCampagnedeel(partij, raadId) {
  const lijst = partij?.lijsten?.[raadId];
  if (!lijst) return false;
  if (!lijst.via) return true;
  return partij.vooruitblik === true && lijst.via === 'onderdelen';
}

/** De partijen met een campagnedeel, in de volgorde van het manifest:
 *  [{ id, naam, onderdelen?, vooruitblik? }]. `onderdelen` staat er alleen bij
 *  een gezamenlijke partij, `vooruitblik: true` alleen bij een aangekondigde
 *  samenvoeging (nooit false, net als in het manifest). De toegangsregels
 *  (toegangslib.mjs) lezen daaruit wie de gezamenlijke kaart mag zien. */
export function partijenMetCampagnedeel(manifest) {
  const raad = (manifest?.verkiezingen ?? []).filter((v) => v.soort === 'GR');
  const laatste = raad[raad.length - 1]?.id;
  if (!laatste) return [];
  return (manifest.partijen ?? [])
    .filter((p) => isDeel(p?.id) && heeftCampagnedeel(p, laatste))
    .map((p) => {
      const uit = { id: p.id, naam: String(p.naam ?? p.id) };
      // Alleen wat de vorm van een partij-id heeft: een onderdeel wordt later
      // met de partij van een koppeling vergeleken.
      const onderdelen = Array.isArray(p.onderdelen) ? p.onderdelen.filter(isDeel) : [];
      if (onderdelen.length) uit.onderdelen = onderdelen;
      // Alleen letterlijk `true` telt: een vooruitblik geeft de leden van de
      // onderdelen toegang, dus bij twijfel is het er geen.
      if (p.vooruitblik === true && onderdelen.length) uit.vooruitblik = true;
      return uit;
    });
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

  /** De partijen met een campagnedeel in deze gemeente. Is het manifest niet
   *  te lezen, dan blijft de vorige stand gelden, en zonder vorige stand is de
   *  lijst leeg: er is dan niemand uit te nodigen en er volgt geen toegang tot
   *  een gezamenlijke kaart uit. De vorige stand en niet meteen leeg, omdat
   *  het oordeel een minuut blijft staan: een pijplijn die net schrijft zou
   *  anders leden een minuut lang buiten hun gezamenlijke kaart houden. */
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
