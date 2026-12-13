// Mensen toelaten en intrekken. Er is geen registratieformulier: een account
// ontstaat alleen doordat iemand met beheerrecht het aanmaakt.
//
//   GET    /api/beheer/bereik                              waar mag ik beheren?
//   GET    /api/beheer/gemeenten/:slug/mensen              wie heeft hier toegang
//   POST   /api/beheer/gemeenten/:slug/mensen              uitnodigen
//   DELETE /api/beheer/gemeenten/:slug/mensen/:id          toegang intrekken
//   POST   /api/beheer/gemeenten/:slug/mensen/:id/uitnodiging   opnieuw sturen
//
// Alleen de platformbeheerder:
//   GET    /api/beheer/gebruikers                          alle accounts
//   PUT    /api/beheer/gebruikers/:id                      (de)activeren
//   POST   /api/beheer/gebruikers/:id/herstel              tweede stap wissen
//   GET    /api/beheer/audit                               het logboek
//
// DE GRENS
//   Elke route onder /gemeenten/:slug zoekt eerst de gemeente bij de slug en
//   toetst dan of dit account dáár beheert. Wat de vrager daarna ziet of
//   aanraakt, is gefilterd op die gemeente (koppelinglib.mjs) en op zijn
//   eigen partijen (toegangslib.mjs). Een partijbeheerder ziet dus niet wie
//   er bij een andere partij of in een andere gemeente is aangesloten.
//   Dat geldt ook bij een aangekondigde samenvoeging: wie een onderdeel
//   beheert, ziet de gezamenlijke kaart, maar beheert de combinatie en het
//   andere onderdeel niet. De lijsten hier tonen koppelingen, niet wat er
//   aan kaarten uit volgt; dat staat in /api/ik.

import { normaliseerEmail, nettNaam } from './lib.mjs';
import { fout, netjes, wisSessies, maakToegangslink, UITNODIGING_DAGEN } from './inlogkern.mjs';
import {
  koppelingenVan, mensenIn, koppelingIn, voegKoppelingToe, verwijderKoppeling,
} from './koppelinglib.mjs';
import {
  beheerBereik, beheertIn, bezwaarTegenToekennen, magIntrekken, zichtbaarVoorBeheerder, isDeel,
} from './toegangslib.mjs';
import { gemeenteBijSlug } from './registerlib.mjs';
import { uitnodigingMail, toegangMail, beveiligingMail } from './maillib.mjs';

export function beheerRoutes(app, c) {
  const { db, register } = c;
  const isAdmin = (req) => req.gebruiker?.platformrol === 'admin';

  const alleenAdmin = (req, res, next) => {
    if (!req.gebruiker) return next(fout(401, 'Log in om dit te zien.'));
    if (!isAdmin(req)) return next(fout(403, 'Dit is alleen voor de platformbeheerder.'));
    next();
  };

  /** De gemeente uit het adres, alleen als dit account daar beheert. Een
   *  onbekende gemeente en een gemeente waar je niets beheert geven hetzelfde
   *  antwoord: je hoort niet te kunnen aflezen welke er bestaan. */
  async function beheerdeGemeente(req) {
    if (!req.gebruiker) throw fout(401, 'Log in om dit te zien.');
    const eigen = isAdmin(req) ? [] : await koppelingenVan(db, req.gebruiker.id);
    const gemeente = await gemeenteBijSlug(db, req.params.slug);
    if (!gemeente || !beheertIn(req.gebruiker, eigen, gemeente.slug)) {
      throw fout(403, 'Je beheert geen toegang in deze gemeente.');
    }
    return { gemeente, eigen };
  }

  const waarTekst = (gemeente, partijNaam) => (partijNaam ? `${partijNaam} in ${gemeente.naam}` : `alle partijen in ${gemeente.naam}`);

  async function stuurUitnodiging(req, gebruiker) {
    const link = await maakToegangslink(c, gebruiker.id, 'uitnodiging');
    await c.mail.stuur({
      naar: gebruiker.email,
      ...uitnodigingMail({ product: c.config.product, naam: gebruiker.naam, link, dagen: UITNODIGING_DAGEN, door: req.gebruiker.naam }),
    });
  }

  app.get('/api/beheer/bereik', netjes(async (req, res) => {
    if (!req.gebruiker) throw fout(401, 'Log in om dit te zien.');
    const uit = [];
    if (isAdmin(req)) {
      for (const g of await db.query('SELECT slug, naam FROM gemeenten ORDER BY naam')) {
        uit.push({ slug: g.slug, naam: g.naam, allePartijen: true, partijen: await register.partijenVan(g.slug) });
      }
    } else {
      const eigen = await koppelingenVan(db, req.gebruiker.id);
      const namen = new Map(eigen.map((k) => [k.gemeente, k.gemeenteNaam]));
      for (const [slug, partijen] of beheerBereik(eigen)) {
        const bekend = await register.partijenVan(slug);
        uit.push({
          slug,
          naam: namen.get(slug),
          allePartijen: partijen === null,
          partijen: partijen === null ? bekend : bekend.filter((p) => partijen.includes(p.id)),
        });
      }
    }
    res.json({ beheerder: isAdmin(req), mailIngesteld: c.mail.ingesteld, gemeenten: uit });
  }));

  app.get('/api/beheer/gemeenten/:slug/mensen', netjes(async (req, res) => {
    const { gemeente, eigen } = await beheerdeGemeente(req);
    const mensen = (await mensenIn(db, gemeente.id))
      .filter((k) => zichtbaarVoorBeheerder(req.gebruiker, eigen, gemeente.slug, k))
      .map((k) => ({
        id: k.id,
        naam: k.naam,
        email: k.email,
        partij: k.partij,
        rol: k.rol,
        actief: k.actief,
        aangenomen: k.aangenomen,
        laatstIngelogd: k.laatstIngelogd,
        isZelf: k.gebruikerId === req.gebruiker.id,
        magIntrekken: k.gebruikerId !== req.gebruiker.id
          && magIntrekken(req.gebruiker, eigen, { slug: gemeente.slug, partij: k.partij, rol: k.rol }),
      }));
    res.json({ gemeente: { slug: gemeente.slug, naam: gemeente.naam }, mensen });
  }));

  app.post('/api/beheer/gemeenten/:slug/mensen', netjes(async (req, res) => {
    const { gemeente, eigen } = await beheerdeGemeente(req);
    const email = normaliseerEmail(req.body?.email);
    const naam = nettNaam(req.body?.naam);
    const rol = req.body?.rol;
    const partij = req.body?.partij == null || req.body.partij === '' ? null : req.body.partij;
    if (!email) throw fout(400, 'Vul een geldig e-mailadres in.');
    if (!naam) throw fout(400, 'Vul een naam in van 2 tot 120 tekens.');
    if (partij !== null && !isDeel(partij)) throw fout(400, 'Onbekende partij.');

    const bekend = await register.partijenVan(gemeente.slug);
    const bezwaar = bezwaarTegenToekennen(req.gebruiker, eigen, { slug: gemeente.slug, partij, rol }, bekend.map((p) => p.id));
    if (bezwaar) throw fout(403, bezwaar);
    if (!c.mail.ingesteld) throw fout(503, 'Mail is niet ingesteld; een uitnodiging kan nu niet worden verstuurd.');

    const sleutel = `uitnodigen:${req.gebruiker.id}`;
    if (c.uitnodigTeller.geblokkeerd(sleutel)) throw fout(429, 'Te veel uitnodigingen in korte tijd; probeer het over een uur opnieuw.');
    c.uitnodigTeller.noteer(sleutel);

    // Bestaat het adres al, dan krijgt dat account er een koppeling bij. De
    // naam blijft zoals de eigenaar hem zelf heeft staan, en het antwoord aan
    // de beheerder is hetzelfde: hij hoort niet te kunnen aflezen wie er al
    // een account heeft (bij een andere partij, in een andere gemeente).
    let [gebruiker] = await db.query('SELECT id, naam, email, wachtwoord_hash FROM gebruikers WHERE email = ?', [email]);
    const nieuw = !gebruiker;
    if (nieuw) {
      const r = await db.query('INSERT INTO gebruikers (email, naam) VALUES (?, ?)', [email, naam]);
      gebruiker = { id: Number(r.insertId), naam, email, wachtwoord_hash: null };
    }
    const toegevoegd = await voegKoppelingToe(db, { gebruikerId: gebruiker.id, gemeenteId: gemeente.id, partij, rol, door: req.gebruiker.id });
    if (toegevoegd) {
      await c.audit.noteer(req, 'beheer.koppeling_toegevoegd', `gebruiker:${gebruiker.id}`, { partij, rol, nieuw }, { gemeenteId: gemeente.id });
    }
    const partijNaam = partij ? bekend.find((p) => p.id === partij)?.naam : null;
    try {
      if (!gebruiker.wachtwoord_hash) await stuurUitnodiging(req, gebruiker);
      else if (toegevoegd) {
        await c.mail.stuur({
          naar: gebruiker.email,
          ...toegangMail({ product: c.config.product, naam: gebruiker.naam, waar: waarTekst(gemeente, partijNaam), link: `${c.config.basisUrl}/login` }),
        });
      }
    } catch (e) {
      console.error('uitnodiging niet verstuurd:', e.message);
      throw fout(502, 'De toegang is vastgelegd, maar de mail kon niet worden verstuurd. Stuur de uitnodiging straks opnieuw.');
    }
    res.status(201).json({ ok: true });
  }));

  /** De koppeling uit het adres, binnen deze gemeente en binnen wat de vrager
   *  mag aanraken. */
  async function beheerdeKoppeling(req) {
    const { gemeente, eigen } = await beheerdeGemeente(req);
    const id = Number(req.params.id);
    const koppeling = Number.isInteger(id) ? await koppelingIn(db, gemeente.id, id) : null;
    if (!koppeling || !zichtbaarVoorBeheerder(req.gebruiker, eigen, gemeente.slug, koppeling)) {
      throw fout(404, 'Onbekende koppeling.');
    }
    return { gemeente, eigen, koppeling };
  }

  app.delete('/api/beheer/gemeenten/:slug/mensen/:id', netjes(async (req, res) => {
    const { gemeente, eigen, koppeling } = await beheerdeKoppeling(req);
    if (koppeling.gebruikerId === req.gebruiker.id) throw fout(409, 'Je kunt je eigen toegang niet intrekken.');
    if (!magIntrekken(req.gebruiker, eigen, { slug: gemeente.slug, partij: koppeling.partij, rol: koppeling.rol })) {
      throw fout(403, 'Dit valt buiten wat je mag beheren.');
    }
    await verwijderKoppeling(db, gemeente.id, koppeling.id);
    await c.audit.noteer(req, 'beheer.koppeling_verwijderd', `gebruiker:${koppeling.gebruikerId}`,
      { partij: koppeling.partij, rol: koppeling.rol }, { gemeenteId: gemeente.id });
    res.json({ ok: true });
  }));

  app.post('/api/beheer/gemeenten/:slug/mensen/:id/uitnodiging', netjes(async (req, res) => {
    const { gemeente, eigen, koppeling } = await beheerdeKoppeling(req);
    if (!magIntrekken(req.gebruiker, eigen, { slug: gemeente.slug, partij: koppeling.partij, rol: koppeling.rol })) {
      throw fout(403, 'Dit valt buiten wat je mag beheren.');
    }
    if (koppeling.aangenomen) throw fout(409, 'Dit account is al in gebruik; een nieuwe uitnodiging is niet nodig.');
    if (!c.mail.ingesteld) throw fout(503, 'Mail is niet ingesteld; een uitnodiging kan nu niet worden verstuurd.');
    const sleutel = `uitnodigen:${req.gebruiker.id}`;
    if (c.uitnodigTeller.geblokkeerd(sleutel)) throw fout(429, 'Te veel uitnodigingen in korte tijd; probeer het over een uur opnieuw.');
    c.uitnodigTeller.noteer(sleutel);
    try { await stuurUitnodiging(req, { id: koppeling.gebruikerId, naam: koppeling.naam, email: koppeling.email }); }
    catch (e) {
      console.error('uitnodiging niet verstuurd:', e.message);
      throw fout(502, 'De mail kon niet worden verstuurd. Probeer het straks opnieuw.');
    }
    await c.audit.noteer(req, 'beheer.uitnodiging_herhaald', `gebruiker:${koppeling.gebruikerId}`, null, { gemeenteId: gemeente.id });
    res.json({ ok: true });
  }));

  // ─── ALLEEN DE PLATFORMBEHEERDER ───────────────────────────────────────────

  app.get('/api/beheer/gebruikers', alleenAdmin, netjes(async (req, res) => {
    const accounts = await db.query(
      `SELECT g.id, g.naam, g.email, g.platformrol, g.actief, g.laatst_ingelogd AS laatstIngelogd,
              (g.wachtwoord_hash IS NOT NULL) AS aangenomen,
              (g.totp_geheim IS NOT NULL) AS totp,
              (SELECT COUNT(*) FROM passkeys p WHERE p.gebruiker_id = g.id) AS passkeys
         FROM gebruikers g ORDER BY g.naam`);
    const uit = [];
    for (const a of accounts) {
      uit.push({
        ...a,
        actief: Boolean(a.actief),
        aangenomen: Boolean(a.aangenomen),
        totp: Boolean(a.totp),
        passkeys: Number(a.passkeys),
        isZelf: a.id === req.gebruiker.id,
        toegang: (await koppelingenVan(db, a.id)).map((k) => ({ gemeente: k.gemeente, gemeenteNaam: k.gemeenteNaam, partij: k.partij, rol: k.rol })),
      });
    }
    res.json({ gebruikers: uit });
  }));

  async function anderAccount(req) {
    const id = Number(req.params.id);
    const [g] = Number.isInteger(id) ? await db.query('SELECT id, naam, email, actief FROM gebruikers WHERE id = ?', [id]) : [];
    if (!g) throw fout(404, 'Onbekend account.');
    // Niet op jezelf: één misklik en er is geen beheerder meer die erin kan.
    if (g.id === req.gebruiker.id) throw fout(409, 'Dit kan niet op je eigen account.');
    return g;
  }

  app.put('/api/beheer/gebruikers/:id', alleenAdmin, netjes(async (req, res) => {
    const g = await anderAccount(req);
    if (typeof req.body?.actief !== 'boolean') throw fout(400, 'Geef aan of het account actief is.');
    await db.query('UPDATE gebruikers SET actief = ? WHERE id = ?', [req.body.actief ? 1 : 0, g.id]);
    if (!req.body.actief) await wisSessies(c, g.id);
    await c.audit.noteer(req, req.body.actief ? 'beheer.account_geactiveerd' : 'beheer.account_gedeactiveerd', `gebruiker:${g.id}`);
    res.json({ ok: true });
  }));

  // Iemand is zijn telefoon kwijt en heeft geen backup-codes meer: de tweede
  // stap wissen. Daarmee vervalt ook het wachtwoord en elke sessie; het account
  // begint opnieuw met een uitnodiging, alsof het net is aangemaakt. Zo kan
  // deze knop nooit een tweede stap weghalen en het wachtwoord laten staan.
  app.post('/api/beheer/gebruikers/:id/herstel', alleenAdmin, netjes(async (req, res) => {
    const g = await anderAccount(req);
    if (!c.mail.ingesteld) throw fout(503, 'Mail is niet ingesteld; de nieuwe uitnodiging kan niet worden verstuurd.');
    await db.query('UPDATE gebruikers SET wachtwoord_hash = NULL, totp_geheim = NULL, backup_codes = NULL WHERE id = ?', [g.id]);
    await db.query('DELETE FROM passkeys WHERE gebruiker_id = ?', [g.id]);
    await wisSessies(c, g.id);
    await c.audit.noteer(req, 'beheer.account_hersteld', `gebruiker:${g.id}`);
    try {
      await c.mail.stuur({ naar: g.email, ...beveiligingMail({ product: c.config.product, naam: g.naam, soort: 'herstel' }) });
      await stuurUitnodiging(req, g);
    } catch (e) {
      console.error('herstelmail niet verstuurd:', e.message);
      throw fout(502, 'Het account is hersteld, maar de mail kon niet worden verstuurd. Maak een nieuwe link met scripts/gebruiker.mjs.');
    }
    res.json({ ok: true });
  }));

  app.get('/api/beheer/audit', alleenAdmin, netjes(async (req, res) => {
    const voor = Number(req.query.voor);
    const rijen = await db.query(
      `SELECT a.id, a.tijd, a.actie, a.doel, a.details, a.ip,
              u.naam AS gebruiker, g.slug AS gemeente
         FROM audit_log a
         LEFT JOIN gebruikers u ON u.id = a.gebruiker_id
         LEFT JOIN gemeenten g ON g.id = a.gemeente_id
        WHERE (? = 0 OR a.id < ?)
        ORDER BY a.id DESC LIMIT 200`,
      Number.isInteger(voor) && voor > 0 ? [1, voor] : [0, 0]);
    res.json({ regels: rijen });
  }));
}
