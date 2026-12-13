// Tempolimieten in het geheugen: mislukte logins, codes, resetaanvragen,
// uitnodigingen. Bewust per proces: er draait één api-container, en een
// herstart die de tellers wist levert een aanvaller hooguit een handvol
// pogingen op. Nginx knijpt daarvóór al op verzoeken per IP.

/** Een teller met een venster: `drempel` pogingen per `vensterMs`. */
export function maakTeller(vensterMs, drempel, nu = () => Date.now()) {
  const kaart = new Map();
  return {
    /** Zit deze sleutel op of over de drempel binnen het venster? */
    geblokkeerd(sleutel) {
      const p = kaart.get(sleutel);
      return Boolean(p && p.tot > nu() && p.n >= drempel);
    },
    /** Noteer een poging; ruimt meteen verlopen sleutels op, zodat de kaart
     *  niet groeit op willekeurige namen of adressen. */
    noteer(sleutel) {
      const p = kaart.get(sleutel);
      if (!p || p.tot <= nu()) kaart.set(sleutel, { n: 1, tot: nu() + vensterMs });
      else p.n += 1;
      for (const [k, v] of kaart) if (v.tot <= nu()) kaart.delete(k);
    },
    wis(sleutel) { kaart.delete(sleutel); },
    get aantal() { return kaart.size; },
  };
}

/** Het adres van de bezoeker. Nginx zet X-Real-IP zelf en overschrijft wat de
 *  bezoeker meestuurt; de api is alleen via nginx bereikbaar. */
export function ipVan(req) {
  const kop = req.headers?.['x-real-ip'];
  return (typeof kop === 'string' && kop) || req.ip || '';
}

// ─── HET SLOT OP MISLUKTE LOGINS ─────────────────────────────────────────────
// Twee sleutels die elkaar aanvullen:
//  - het genormaliseerde e-mailadres: telt ook als het account niet bestaat,
//    zodat het antwoord niet verschilt tussen bestaande en verzonnen adressen;
//  - het gevonden account: één teller per account, hoe het adres ook is getikt.
// Het voorvoegsel houdt de twee uit elkaar en uit de buurt van de teller voor
// de tweede stap ('2fa:<id>'). De IP-teller bewaakt het proberen van één
// wachtwoord op veel accounts.

export const naamSleutel = (invoer) => `n:${String(invoer ?? '').trim().toLowerCase()}`;
export const accountSleutel = (gebruikerId) => `u:${gebruikerId}`;

export function maakLoginslot(naamTeller, ipTeller) {
  return {
    geblokkeerd({ naam, ip, gebruikerId = null }) {
      if (naamTeller.geblokkeerd(naamSleutel(naam))) return true;
      if (gebruikerId != null && naamTeller.geblokkeerd(accountSleutel(gebruikerId))) return true;
      return Boolean(ip && ipTeller.geblokkeerd(ip));
    },
    misser({ naam, ip, gebruikerId = null }) {
      naamTeller.noteer(naamSleutel(naam));
      if (gebruikerId != null) naamTeller.noteer(accountSleutel(gebruikerId));
      if (ip) ipTeller.noteer(ip);
    },
    /** Goed wachtwoord: de naam- en accountteller mogen leeg. De IP-teller
     *  blijft staan; een geslaagde login op het ene account zegt niets over
     *  de pogingen op andere. */
    gelukt({ naam, gebruikerId }) {
      naamTeller.wis(naamSleutel(naam));
      if (gebruikerId != null) naamTeller.wis(accountSleutel(gebruikerId));
    },
  };
}

// ─── WACHTEN OP DE DATABASE ──────────────────────────────────────────────────
// Na een herstart van de server start Docker alle containers tegelijk; de api
// is dan sneller dan MariaDB. Wachten tot er een verbinding is, begrensd: is
// de database na het budget nog weg, dan is dat een storing en gaat de fout
// door naar de harde stop in server.mjs.
export async function wachtOp(probeer, {
  maxMs = 120_000,
  pauzeMs = 2_000,
  log = console.log,
  nu = Date.now,
  slaap = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const tot = nu() + maxMs;
  for (let poging = 1; ; poging++) {
    try {
      await probeer();
      if (poging > 1) log(`database bereikbaar na ${poging} pogingen`);
      return;
    } catch (e) {
      if (nu() >= tot) throw e;
      if (poging === 1) log(`database nog niet bereikbaar (${e.code || e.message}); ik wacht`);
      await slaap(pauzeMs);
    }
  }
}
