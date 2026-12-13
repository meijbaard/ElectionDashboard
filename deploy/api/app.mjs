// De api als Express-app, los van het opstarten (server.mjs): zo kunnen de
// toetsen hem met een eigen database en een eigen klok bouwen.
//
// De schil verbergt alleen wat iemand niet mag zien; hier en in nginx wordt
// het afgedwongen. Elke route gaat ervan uit dat het verzoek van een
// willekeurige afzender kan komen.

import express from 'express';
import { nieuwToken, sha256 } from './lib.mjs';
import {
  SESSIE_GELDIG, HERBEVESTIGD_SECONDEN, AANRAAK_MINUTEN, isHerbevestigd,
  cookieNaam, cookieWaarden, maakTickets, maakTotpReplayWacht,
} from './sessielib.mjs';
import { maakTeller, maakLoginslot } from './tempolib.mjs';
import { maakAudit } from './auditlib.mjs';
import { netjes } from './inlogkern.mjs';
import { inlogRoutes } from './inlogroutes.mjs';
import { accountRoutes } from './accountroutes.mjs';
import { beheerRoutes } from './beheerroutes.mjs';
import { poortRoutes } from './poortroutes.mjs';

/** De instellingen uit de omgeving, gecontroleerd. Gooit met een leesbare
 *  melding als er iets ontbreekt: liever niet starten dan half. */
export function leesConfig(omgeving = process.env) {
  const ruw = String(omgeving.BASE_URL ?? '').trim().replace(/\/+$/, '');
  let url;
  try { url = new URL(ruw); } catch { throw new Error('BASE_URL ontbreekt of is geen adres (bv. https://verkiezingen.voorbeeld.nl).'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' ) {
    throw new Error('BASE_URL moet het kale adres van de site zijn, zonder pad.');
  }
  const cookieVeilig = omgeving.COOKIE_SECURE !== 'false';
  if (cookieVeilig && url.protocol !== 'https:') {
    throw new Error('BASE_URL is geen https-adres. Alleen om lokaal te proberen: zet COOKIE_SECURE=false.');
  }
  return {
    basisUrl: url.origin,
    origin: url.origin,
    // Passkeys zijn aan dit domein gebonden: na een domeinwissel registreert
    // iedereen opnieuw.
    rpId: url.hostname,
    cookieVeilig,
    product: String(omgeving.PRODUCT_NAAM || 'Verkiezingsdashboard').slice(0, 60),
  };
}

// Mutaties die zonder sessie mogen: de aanmelding zelf. Elk heeft zijn eigen
// bewijs (wachtwoord, ticket of eenmalige link) en zijn eigen tempolimiet.
const OPEN_MUTATIES = new Set([
  '/api/login', '/api/login/code', '/api/login/passkey', '/api/logout',
  '/api/setup/totp-start', '/api/setup/totp', '/api/setup/passkey-start', '/api/setup/passkey',
  '/api/wachtwoord-vergeten', '/api/toegang/token', '/api/toegang/wachtwoord',
]);

export function maakApp({ db, mail, register, kluis, config, log = console.error }) {
  const kwartier = 15 * 60_000;
  const uur = 60 * 60_000;
  const c = {
    db, mail, register, kluis, config,
    audit: maakAudit(db, log),
    tickets: maakTickets(nieuwToken),        // tussen wachtwoord en tweede stap
    uitdagingen: maakTickets(nieuwToken),    // WebAuthn en TOTP-voorstellen
    replay: maakTotpReplayWacht(),
    // Per naam (gericht kraken van één account) en per IP (één wachtwoord op
    // veel accounts). De IP-teller staat ruimer: achter één kantooradres
    // kunnen meer mensen tegelijk inloggen.
    slot: maakLoginslot(maakTeller(kwartier, 10), maakTeller(kwartier, 30)),
    codeTeller: maakTeller(kwartier, 10),
    herbevestigTeller: maakTeller(kwartier, 10),
    resetTeller: maakTeller(uur, 5),
    linkTeller: maakTeller(kwartier, 20),
    uitnodigTeller: maakTeller(uur, 30),
  };

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // Antwoorden van de api horen in geen enkele cache: ze hangen af van wie er
  // vraagt.
  app.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

  // ─── SESSIE ────────────────────────────────────────────────────────────────
  // req.gebruiker = wie er is ingelogd (of null). req.sessie draagt wat alleen
  // deze sessie aangaat: de hash, en of de herbevestiging nog geldt.
  app.use(netjes(async (req, res, next) => {
    req.gebruiker = null;
    req.sessie = null;
    for (const token of cookieWaarden(req.headers.cookie, cookieNaam(config.cookieVeilig))) {
      if (token.length > 200) continue;
      const hash = sha256(token);
      const [rij] = await db.query(
        `SELECT g.id, g.email, g.naam, g.platformrol, ${HERBEVESTIGD_SECONDEN} AS herbevestigd_sec
           FROM sessies s JOIN gebruikers g ON g.id = s.gebruiker_id
          WHERE s.token_hash = ? AND ${SESSIE_GELDIG} AND g.actief = 1`, [hash]);
      if (!rij) continue;
      const { herbevestigd_sec: sec, ...gebruiker } = rij;
      req.gebruiker = gebruiker;
      req.sessie = { hash, herbevestigd: isHerbevestigd(sec) };
      await db.query(
        `UPDATE sessies SET laatst_actief = NOW()
          WHERE token_hash = ? AND laatst_actief < NOW() - INTERVAL ${AANRAAK_MINUTEN} MINUTE`, [hash]);
      break;
    }
    next();
  }));

  // ─── SCHRIJVEN ─────────────────────────────────────────────────────────────
  // Drie lagen tegen een verzoek dat een andere site namens de bezoeker doet:
  // het cookie is SameSite=Lax, een schrijfverzoek moet JSON zijn (dat kan een
  // formulier op een andere site niet sturen zonder dat de browser eerst om
  // toestemming vraagt), en als de browser een Origin meestuurt, moet dat de
  // onze zijn.
  app.use((req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (origin && origin !== config.origin) {
      return res.status(403).json({ fout: 'Dit verzoek komt van een ander adres.' });
    }
    if (req.method !== 'DELETE' && !req.is('application/json')) {
      return res.status(415).json({ fout: 'Content-Type moet application/json zijn.' });
    }
    if (!req.gebruiker && !OPEN_MUTATIES.has(req.path)) {
      return res.status(401).json({ fout: 'Log in om dit te doen.' });
    }
    next();
  });

  poortRoutes(app, c);
  inlogRoutes(app, c);
  accountRoutes(app, c);
  beheerRoutes(app, c);

  app.use((req, res) => res.status(404).json({ fout: 'Onbekend adres.' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
      return res.status(400).json({ fout: 'Het verzoek is niet te lezen.' });
    }
    if (err?.zichtbaar && err.status) return res.status(err.status).json({ fout: err.message });
    log(`${req.method} ${req.path}:`, err);
    res.status(500).json({ fout: 'Serverfout.' });
  });

  app.context = c;     // voor de toetsen en het opruimen in server.mjs
  return app;
}
