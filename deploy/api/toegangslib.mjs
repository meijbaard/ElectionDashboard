// Wie mag wat zien en wie mag wie toelaten: de beslisregels, zonder database.
//
// HET MODEL
//   Een account heeft hooguit één platformrol ('admin': beheert alles) en nul
//   of meer koppelingen. Een koppeling is (gemeente, partij, rol):
//     rol     partij_beheerder  ziet het campagnedeel en beheert de partijgenoten
//             partij_lid        ziet het campagnedeel
//     partij  een partij-id, of null: alle partijen in die gemeente
//   Wie geen koppeling heeft voor een gemeente en partij, krijgt daar niets van.
//
// DE GEZAMENLIJKE KAART
//   Gaan partijen samen verder (in het manifest: een partij met `onderdelen`
//   en `vooruitblik`), dan maakt de pijplijn ook een kaart voor de combinatie.
//   Een koppeling aan een onderdeel laat die kaart zien: wie bij een van de
//   partijen hoort, plant de gezamenlijke campagne mee. Is een onderdeel zelf
//   een gezamenlijke lijst (Roos en Eik gaat met Lokaal Belang samen), dan
//   noemt het manifest bij de combinatie alleen de losse partijen (Roos, Eik,
//   Lokaal Belang). Een koppeling aan Roos en Eik telt dan ook: al haar
//   onderdelen gaan in de combinatie op. Verder gaat het niet:
//     - de kaart van het andere onderdeel blijft dicht;
//     - een koppeling aan de combinatie zelf geeft alleen de gezamenlijke
//       kaart, niet die van de onderdelen;
//     - het is alleen kijken. Wie leden van een onderdeel beheert, beheert
//       daarmee niet de combinatie of het andere onderdeel: uitnodigen,
//       intrekken en inzien volgen de koppeling zelf (zie binnenBereik).
//   Welke combinaties er zijn, staat in de openbare data. De routes halen de
//   partijen van de gemeente uit het register (registerlib.mjs) en geven ze
//   mee; zonder die lijst geldt alleen de koppeling zelf.
//
// Alles hier is puur: de routes halen de koppelingen op en vragen deze
// functies om het oordeel. Zo is elke regel te toetsen zonder database
// (toegangslib.test.mjs) en staat er maar één versie van.

export const ROLLEN = ['partij_beheerder', 'partij_lid'];

// Een gemeenteslug of partij-id: kleine letters, cijfers en losse streepjes.
// Niets anders komt in een pad of een query terecht.
const DEEL = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isDeel = (waarde) => typeof waarde === 'string' && waarde.length <= 80 && DEEL.test(waarde);

const isAdmin = (gebruiker) => gebruiker?.platformrol === 'admin';

// ─── DE POORT OP DE AFGESCHERMDE BESTANDEN ───────────────────────────────────

/** Het pad zoals een webserver het uitlevert: procentcodering weg, dubbele
 *  schuine strepen samengevoegd, `.` en `..` opgelost. Null als het pad iets
 *  bevat wat in een bestandspad niets te zoeken heeft. Nginx geeft het al
 *  genormaliseerd door; de api doet het zelf nog eens, zodat het oordeel niet
 *  afhangt van één regel in de nginx-configuratie. */
export function normaliseerPad(ruw) {
  if (typeof ruw !== 'string' || !ruw.startsWith('/') || ruw.length > 500) return null;
  let pad = ruw.split(/[?#]/)[0];
  // Hooguit twee keer decoderen: wie dubbel codeert (%252e) wil iets
  // verbergen, en na twee rondes moet het pad stabiel zijn.
  for (let ronde = 0; ronde < 2; ronde++) {
    let gedecodeerd;
    try { gedecodeerd = decodeURIComponent(pad); } catch { return null; }
    if (gedecodeerd === pad) break;
    pad = gedecodeerd;
    if (ronde === 1 && /%[0-9a-f]{2}/i.test(pad)) return null;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(pad)) return null;
  const uit = [];
  for (const deel of pad.split('/')) {
    if (deel === '' || deel === '.') continue;
    if (deel === '..') {
      if (!uit.length) return null;      // boven de root uit
      uit.pop();
      continue;
    }
    uit.push(deel);
  }
  return `/${uit.join('/')}`;
}

/** Ontleedt /partij-data/<gemeente>/<partij>/<bestand>.json. Alleen precies
 *  die vorm; alles wat afwijkt is null en daarmee dicht. */
export function ontleedPartijPad(ruw) {
  const pad = normaliseerPad(ruw);
  if (!pad) return null;
  const delen = pad.split('/');
  if (delen.length !== 5 || delen[1] !== 'partij-data') return null;
  const [, , slug, partij, bestand] = delen;
  if (!isDeel(slug) || !isDeel(partij)) return null;
  if (!/^[a-z0-9_]+\.json$/.test(bestand)) return null;
  return { slug, partij, bestand };
}

/** Hoe hoort `eigenPartij` bij de combinatie `doel`? De plek van het eerste
 *  eigen onderdeel in de combinatie, of -1 als ze er niet in opgaat.
 *  `doel` en `partijen` komen uit het register ({ id, onderdelen?, vooruitblik? }).
 *
 *  Twee manieren, en geen derde:
 *    - de partij staat zelf tussen de onderdelen van de combinatie;
 *    - de partij is zelf een gezamenlijke lijst waarvan ALLE onderdelen tussen
 *      die van de combinatie staan. De pijplijn vlakt een geneste samenvoeging
 *      uit tot losse partijen; zonder deze regel zou wie aan de gezamenlijke
 *      lijst zelf is gekoppeld de kaart missen die elk van haar onderdelen
 *      wel krijgt. Alle onderdelen, niet één: een lijst die maar half in de
 *      combinatie opgaat, hoort er niet bij.
 *  Dat de partij onderdelen heeft, staat in het register; staat ze daar niet
 *  in (geen campagnedeel, of het register kon het manifest niet lezen), dan
 *  telt alleen de eerste manier. */
function plekIn(eigenPartij, doel, partijen) {
  if (eigenPartij == null || !Array.isArray(doel?.onderdelen)) return -1;
  const zelf = doel.onderdelen.indexOf(eigenPartij);
  if (zelf >= 0) return zelf;
  // De combinatie zelf is geen onderdeel van zichzelf.
  if (eigenPartij === doel.id) return -1;
  const eigen = (partijen ?? []).find((p) => p.id === eigenPartij);
  // Zonder onderdelen is `every` waar voor een lege lijst: dan zou elke
  // losse partij bij elke combinatie horen.
  if (!Array.isArray(eigen?.onderdelen) || !eigen.onderdelen.length) return -1;
  const plekken = eigen.onderdelen.map((onderdeel) => doel.onderdelen.indexOf(onderdeel));
  return plekken.every((plek) => plek >= 0) ? Math.min(...plekken) : -1;
}

/** Geeft een koppeling aan `eigenPartij` ook toegang tot de kaart van `doel`?
 *  Alleen bij een aangekondigde samenvoeging, en alleen van onderdeel naar
 *  combinatie: wie aan de combinatie is gekoppeld, ziet daarmee niet de kaart
 *  van een onderdeel, en wat via een onderdeel meekomt geeft zelf niets door. */
function komtMee(eigenPartij, doel, partijen) {
  return doel?.vooruitblik === true && plekIn(eigenPartij, doel, partijen) >= 0;
}

/** Mag dit account het campagnedeel van deze partij in deze gemeente zien?
 *  `partijen` zijn de partijen met een campagnedeel in díé gemeente, zoals
 *  het register ze geeft (register.partijenVan(slug)). Ontbreekt de lijst of
 *  is hij leeg, dan telt alleen een koppeling aan de partij zelf. */
export function magPartij(gebruiker, koppelingen, slug, partij, partijen) {
  if (!gebruiker) return false;
  if (isAdmin(gebruiker)) return true;
  const hier = (koppelingen ?? []).filter((k) => k.gemeente === slug);
  if (hier.some((k) => k.partij == null || k.partij === partij)) return true;
  const doel = (partijen ?? []).find((p) => p.id === partij);
  return hier.some((k) => komtMee(k.partij, doel, partijen));
}

/** De gezamenlijke kaarten in deze gemeente die dit account ziet zonder er
 *  zelf aan gekoppeld te zijn: [{ partij, naam, via }], met in `via` de eigen
 *  partijen waar de toegang uit volgt. Voor /api/ik, zodat de schil het menu
 *  kan tonen; de poort vraagt magPartij en komt op hetzelfde uit (de toets
 *  houdt die twee naast elkaar). Leeg voor wie alle partijen al ziet. */
export function meekomendeKaarten(koppelingen, slug, partijen) {
  const hier = (koppelingen ?? []).filter((k) => k.gemeente === slug);
  if (hier.some((k) => k.partij == null)) return [];
  const eigen = [...new Set(hier.map((k) => k.partij))];
  const uit = [];
  for (const doel of partijen ?? []) {
    if (eigen.includes(doel.id)) continue;
    // In de volgorde van de combinatie, niet die van de koppelingen: zo
    // staat er voor iedereen hetzelfde. Een gezamenlijke lijst staat op de
    // plek van haar eerste onderdeel, achter dat onderdeel zelf.
    const plek = (partij) => plekIn(partij, doel, partijen);
    const zelf = (partij) => (doel.onderdelen.includes(partij) ? 0 : 1);
    const via = eigen.filter((partij) => komtMee(partij, doel, partijen))
      .sort((a, b) => plek(a) - plek(b) || zelf(a) - zelf(b) || (a < b ? -1 : 1));
    if (via.length) uit.push({ partij: doel.id, naam: doel.naam ?? null, via });
  }
  return uit;
}

/** Het oordeel van de poort: 'open' of 'verboden'. Dicht tenzij: een pad dat
 *  de poort niet begrijpt, gaat niet open. `partijen` zijn de partijen met een
 *  campagnedeel in de gemeente uit het pad (zie magPartij). */
export function beoordeelPartijPad(ruw, gebruiker, koppelingen, partijen) {
  const doel = ontleedPartijPad(ruw);
  if (!doel) return 'verboden';
  return magPartij(gebruiker, koppelingen, doel.slug, doel.partij, partijen) ? 'open' : 'verboden';
}

// ─── WIE MAG WIE TOELATEN ────────────────────────────────────────────────────
// Een partijbeheerder beheert alleen de leden van zijn eigen partij in zijn
// eigen gemeente, en geeft nooit meer weg dan hij zelf heeft. Een beheerder
// aanwijzen doet alleen de platformbeheerder: anders kan één account zichzelf
// vermenigvuldigen.
//
// Het bereik volgt de koppeling zelf en niet magPartij. Dat een beheerder van
// een onderdeel de gezamenlijke kaart ziet, maakt hem dus geen beheerder van
// de combinatie: leden toelaten bij de combinatie doet wie aan de combinatie
// zelf als beheerder is gekoppeld, wie alle partijen in de gemeente beheert,
// of de platformbeheerder. Anders zou het bestuur van de ene partij leden
// toelaten namens de andere.

/** De bereiken waarin dit account mensen mag beheren: per gemeente welke
 *  partijen (null = alle). Voor de platformbeheerder is dat alles; de routes
 *  vragen dat apart op. */
export function beheerBereik(koppelingen) {
  const perGemeente = new Map();
  for (const k of koppelingen ?? []) {
    if (k.rol !== 'partij_beheerder') continue;
    const huidig = perGemeente.get(k.gemeente);
    if (huidig === null) continue;                     // al alle partijen
    if (k.partij == null) perGemeente.set(k.gemeente, null);
    else perGemeente.set(k.gemeente, [...new Set([...(huidig ?? []), k.partij])]);
  }
  return perGemeente;
}

/** Beheert dit account mensen in deze gemeente (in welk bereik dan ook)? */
export function beheertIn(gebruiker, koppelingen, slug) {
  return isAdmin(gebruiker) || beheerBereik(koppelingen).has(slug);
}

/** Valt een koppeling (partij, rol) binnen wat deze beheerder mag aanraken?
 *  Voor toekennen en intrekken dezelfde regel: wat je niet mag geven, mag je
 *  ook niet afnemen. */
function binnenBereik(gebruiker, koppelingen, { slug, partij, rol }) {
  if (isAdmin(gebruiker)) return true;
  const bereik = beheerBereik(koppelingen);
  if (!bereik.has(slug)) return false;
  if (rol !== 'partij_lid') return false;
  const partijen = bereik.get(slug);
  if (partijen === null) return true;                  // beheert alle partijen hier
  return partij != null && partijen.includes(partij);
}

/** Waarom deze toekenning niet mag, of null als hij mag. `bekendePartijen`
 *  zijn de partij-id's met een campagnedeel in die gemeente. */
export function bezwaarTegenToekennen(gebruiker, koppelingen, doel, bekendePartijen) {
  if (!ROLLEN.includes(doel.rol)) return 'Onbekende rol.';
  if (doel.partij != null && !(bekendePartijen ?? []).includes(doel.partij)) {
    return 'Deze partij heeft geen campagnedeel in deze gemeente.';
  }
  if (!binnenBereik(gebruiker, koppelingen, doel)) {
    return 'Dit valt buiten wat je mag beheren.';
  }
  return null;
}

export function magIntrekken(gebruiker, koppelingen, koppeling) {
  return binnenBereik(gebruiker, koppelingen, koppeling);
}

/** Welke koppelingen uit een gemeente mag deze beheerder zien? De
 *  platformbeheerder alles; een partijbeheerder alleen die van zijn eigen
 *  partijen: wie er bij een andere partij is aangesloten, gaat hem niet aan. */
export function zichtbaarVoorBeheerder(gebruiker, koppelingen, slug, koppeling) {
  if (isAdmin(gebruiker)) return true;
  const bereik = beheerBereik(koppelingen);
  if (!bereik.has(slug)) return false;
  const partijen = bereik.get(slug);
  if (partijen === null) return true;
  return koppeling.partij != null && partijen.includes(koppeling.partij);
}
