// De regels voor hoe lang een sessie geldt en wat hij bewijst, op één plek.
//
// TWEE GRENZEN
//   Absoluut: een sessie leeft hooguit SESSIE_MAX_DAGEN, hoe actief je ook
//   bent. Inactief: wie SESSIE_INACTIEF_UREN niets doet, is uitgelogd. Een
//   laptop die op het partijkantoor openstaat, is de volgende ochtend dicht.
//
// De voorwaarde staat als SQL-fragment, zodat de klok van de database beslist
// en niet die van de api: twee klokken die uiteenlopen mogen de regel niet
// ongemerkt verruimen.

export const SESSIE_MAX_DAGEN = 7;
export const SESSIE_INACTIEF_UREN = 8;

// laatst_actief wordt hooguit eens per vijf minuten bijgewerkt: de schil doet
// meerdere verzoeken per pagina, en elk daarvan een schrijfactie is zonde.
export const AANRAAK_MINUTEN = 5;

export const SESSIE_GELDIG =
  `s.verloopt > NOW() AND s.laatst_actief > NOW() - INTERVAL ${SESSIE_INACTIEF_UREN} HOUR`;

/** De naam van het sessiecookie. Met `__Host-` weigert de browser het cookie
 *  als het niet Secure is, een Domain heeft of een ander pad dan /: een
 *  subdomein of een onversleutelde pagina kan het dan niet zetten of
 *  overschrijven. Zonder https (alleen bij lokaal proberen) kan dat voorvoegsel
 *  niet, en heet het cookie gewoon `sessie`. */
export const cookieNaam = (veilig) => (veilig ? '__Host-sessie' : 'sessie');

export function cookieRegel(token, veilig) {
  return `${cookieNaam(veilig)}=${token}; Path=/; Max-Age=${SESSIE_MAX_DAGEN * 86400}; HttpOnly; SameSite=Lax${veilig ? '; Secure' : ''}`;
}

export function cookieWisRegel(veilig) {
  return `${cookieNaam(veilig)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${veilig ? '; Secure' : ''}`;
}

/** Alle waarden van het sessiecookie in de kop, niet alleen de eerste: na een
 *  wissel van cookienaam of -vorm kan de browser er tijdelijk twee sturen. */
export function cookieWaarden(kop, naam) {
  const uit = [];
  for (const deel of String(kop ?? '').split(';')) {
    const [n, ...rest] = deel.trim().split('=');
    if (n === naam && rest.length) uit.push(rest.join('='));
  }
  return uit;
}

// ─── HERBEVESTIGING ──────────────────────────────────────────────────────────
// Een sessie bewijst dat iemand ooit heeft ingelogd, niet dat hij nu achter het
// toetsenbord zit. Wie een sessie overneemt (een onbewaakte laptop, een gestolen
// cookie), zou anders een eigen passkey kunnen toevoegen en daarmee een
// blijvende ingang hebben. Daarom: wie zijn wachtwoord of tweede factor
// wijzigt, bewijst eerst opnieuw wie hij is. Per sessie, niet per account: een
// herbevestiging op de laptop geeft een gekaapte sessie elders niets.
export const HERBEVESTIG_MINUTEN = 10;
export const HERBEVESTIGD_SECONDEN = 'TIMESTAMPDIFF(SECOND, s.herbevestigd_op, NOW())';

/** `secondenGeleden` komt uit HERBEVESTIGD_SECONDEN: null als er nooit is
 *  herbevestigd. Een negatieve waarde (na een klokwissel) telt niet: bij
 *  twijfel opnieuw vragen. */
export function isHerbevestigd(secondenGeleden, minuten = HERBEVESTIG_MINUTEN) {
  if (secondenGeleden == null) return false;
  const s = Number(secondenGeleden);
  return Number.isFinite(s) && s >= 0 && s < minuten * 60;
}

// ─── TOTP-REPLAY ─────────────────────────────────────────────────────────────
// Een TOTP-code is anderhalve minuut bruikbaar (het vak ervoor en erna tellen
// mee). Zonder geheugen kan wie hem afkijkt hem nog een keer gebruiken. Daarom
// per account het laatst gebruikte tijdvak: een code uit dat vak of een eerder
// vak wordt geweigerd. In het geheugen van één proces, net als de
// tempolimieten: na negentig seconden is het waardeloos. Draait de api ooit met
// meer replica's, dan hoort dit in de database.
export function maakTotpReplayWacht() {
  const laatste = new Map();      // gebruiker → laatst gebruikte stap
  return {
    /** true en onthouden als de code nieuw is, false bij een herhaling. */
    gebruik(gebruikerId, stap) {
      const vorige = laatste.get(gebruikerId);
      if (vorige != null && stap <= vorige) return false;
      laatste.set(gebruikerId, stap);
      if (laatste.size > 1000) {
        for (const [id, s] of laatste) if (s < stap - 2) laatste.delete(id);
      }
      return true;
    },
  };
}

// ─── TICKETS ─────────────────────────────────────────────────────────────────
// Een goed wachtwoord levert geen sessie op maar een kortlevend ticket; pas na
// de tweede stap, of de verplichte eerste instelling ervan, komt het cookie.
// Tickets leven in het geheugen: bij een herstart begint een halve aanmelding
// gewoon opnieuw.
export const TICKET_MINUTEN = 5;

export function maakTickets(maakToken, nu = () => Date.now()) {
  const kaart = new Map();        // token → { doel, verloopt, ...gegevens }
  const ruimOp = () => { for (const [t, info] of kaart) if (info.verloopt <= nu()) kaart.delete(t); };
  return {
    nieuw(doel, gegevens = {}) {
      ruimOp();
      const token = maakToken();
      kaart.set(token, { ...gegevens, doel, verloopt: nu() + TICKET_MINUTEN * 60_000 });
      return token;
    },
    /** Het ticket als het bestaat, nog geldt en voor dit doel is. */
    lees(token, doel) {
      const info = kaart.get(typeof token === 'string' ? token : '');
      if (!info || info.verloopt <= nu() || info.doel !== doel) return null;
      return info;
    },
    wis(token) { kaart.delete(token); },
    get aantal() { return kaart.size; },
  };
}
