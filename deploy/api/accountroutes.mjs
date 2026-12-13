// Het eigen account: wie ben ik, wat mag ik zien, en mijn beveiliging.
//
//   GET    /api/ik                         het contract met de schil (stores/sessie.ts)
//   PUT    /api/ik                         naam wijzigen
//   POST   /api/beveiliging/herbevestig    opnieuw bewijzen wie je bent
//   POST   /api/beveiliging/wachtwoord     wachtwoord wijzigen
//   GET    /api/passkeys                   + opties, toevoegen, verwijderen
//   POST   /api/beveiliging/totp-start     code-app instellen of vervangen
//   POST   /api/beveiliging/totp
//   DELETE /api/beveiliging/totp
//   POST   /api/beveiliging/backup-codes   nieuwe codes; de oude vervallen
//
// Wie zijn wachtwoord of tweede stap wijzigt, heeft eerst herbevestigd (zie
// sessielib.mjs). En er blijft altijd minstens één tweede stap over.

import { controleerWachtwoord, hashWachtwoord, wachtwoordBezwaar, nettNaam } from './lib.mjs';
import {
  fout, netjes, factorenVan, zetBackupCodes, wisSessies,
  totpVoorstel, totpBewaar, passkeyRegistratieOpties, passkeyBewaar,
} from './inlogkern.mjs';
import { koppelingenVan } from './koppelinglib.mjs';
import { beheerBereik, meekomendeKaarten } from './toegangslib.mjs';
import { beveiligingMail } from './maillib.mjs';

export function accountRoutes(app, c) {
  const { db, uitdagingen } = c;

  const ingelogd = (req, res, next) => (req.gebruiker ? next() : next(fout(401, 'Log in om dit te zien.')));
  const herbevestigd = (req, res, next) => {
    if (!req.gebruiker) return next(fout(401, 'Log in om dit te doen.'));
    if (!req.sessie.herbevestigd) {
      return res.status(403).json({ fout: 'Bevestig eerst je wachtwoord.', herbevestigen: true });
    }
    next();
  };

  /** Een melding naar de eigenaar van het account: merkt hij een wijziging op
   *  die hij niet zelf deed, dan weet hij het meteen. */
  function meld(req, soort) {
    if (!c.mail.ingesteld) return;
    c.mail.stuur({ naar: req.gebruiker.email, ...beveiligingMail({ product: c.config.product, naam: req.gebruiker.naam, soort }) })
      .catch((e) => console.error('melding niet verstuurd:', e.message));
  }

  app.get('/api/ik', netjes(async (req, res) => {
    if (!req.gebruiker) return res.json({ ingelogd: false });
    const g = req.gebruiker;
    const koppelingen = await koppelingenVan(db, g.id);
    const beheerder = g.platformrol === 'admin';
    // Wat dit account mag zien: per koppeling één regel, met de naam van de
    // partij erbij zodat de schil geen kenmerk hoeft te tonen. Daarachter,
    // per gemeente, de gezamenlijke kaarten die uit die koppelingen volgen
    // (een aangekondigde samenvoeging waar de eigen partij een onderdeel van
    // is). Zo'n regel draagt `viaOnderdelen` en is altijd alleen kijken
    // ('partij_lid'), ook voor wie zijn eigen partij beheert: er hoort geen
    // koppeling bij, dus er valt niets mee te beheren of in te trekken.
    const toegang = [];
    const gemeenten = [...new Set(koppelingen.map((k) => k.gemeente))];
    for (const slug of gemeenten) {
      const hier = koppelingen.filter((k) => k.gemeente === slug);
      const partijen = await c.register.partijenVan(slug);
      for (const k of hier) {
        const partijNaam = k.partij ? partijen.find((p) => p.id === k.partij)?.naam ?? null : null;
        toegang.push({ gemeente: k.gemeente, gemeenteNaam: k.gemeenteNaam, partij: k.partij, partijNaam, rol: k.rol });
      }
      for (const kaart of meekomendeKaarten(koppelingen, slug, partijen)) {
        toegang.push({
          gemeente: slug, gemeenteNaam: hier[0].gemeenteNaam, partij: kaart.partij, partijNaam: kaart.naam,
          rol: 'partij_lid', viaOnderdelen: kaart.via,
        });
      }
    }
    res.json({
      ingelogd: true,
      naam: g.naam,
      email: g.email,
      beheerder,
      toegang,
      // Mag dit account mensen uitnodigen? Stuurt alleen of de schil dat deel
      // van de pagina Account toont; de routes toetsen het zelf opnieuw. Uit
      // de koppelingen, niet uit `toegang`: een gezamenlijke kaart die
      // meekomt, maakt niemand beheerder.
      beheert: beheerder || beheerBereik(koppelingen).size > 0,
      herbevestigd: req.sessie.herbevestigd,
      factoren: await factorenVan(c, g.id),
    });
  }));

  app.put('/api/ik', ingelogd, netjes(async (req, res) => {
    const naam = nettNaam(req.body?.naam);
    if (!naam) throw fout(400, 'Vul een naam in van 2 tot 120 tekens.');
    await db.query('UPDATE gebruikers SET naam = ? WHERE id = ?', [naam, req.gebruiker.id]);
    res.json({ ok: true, naam });
  }));

  // ─── HERBEVESTIGEN ─────────────────────────────────────────────────────────
  // Met het wachtwoord: dat heeft wie alleen het sessiecookie in handen kreeg
  // niet. Begrensd in pogingen, anders is dit een plek om het wachtwoord te
  // raden zonder dat het loginslot meetelt.
  async function toetsWachtwoord(req, wachtwoord) {
    const sleutel = `herbevestig:${req.gebruiker.id}`;
    if (c.herbevestigTeller.geblokkeerd(sleutel)) throw fout(429, 'Te veel pogingen; probeer het over een kwartier opnieuw.');
    const [g] = await db.query('SELECT wachtwoord_hash FROM gebruikers WHERE id = ?', [req.gebruiker.id]);
    if (!(await controleerWachtwoord(g?.wachtwoord_hash, wachtwoord))) {
      c.herbevestigTeller.noteer(sleutel);
      await c.audit.noteer(req, 'beveiliging.herbevestiging_mislukt');
      throw fout(401, 'Dit wachtwoord klopt niet.');
    }
    c.herbevestigTeller.wis(sleutel);
  }

  app.post('/api/beveiliging/herbevestig', ingelogd, netjes(async (req, res) => {
    await toetsWachtwoord(req, req.body?.wachtwoord);
    await db.query('UPDATE sessies SET herbevestigd_op = NOW() WHERE token_hash = ?', [req.sessie.hash]);
    res.json({ ok: true });
  }));

  app.post('/api/beveiliging/wachtwoord', ingelogd, netjes(async (req, res) => {
    await toetsWachtwoord(req, req.body?.huidig);
    const bezwaar = wachtwoordBezwaar(req.body?.nieuw, req.gebruiker.email);
    if (bezwaar) throw fout(400, bezwaar);
    if (req.body.nieuw === req.body.huidig) throw fout(400, 'Kies een ander wachtwoord dan het huidige.');
    await db.query('UPDATE gebruikers SET wachtwoord_hash = ? WHERE id = ?',
      [await hashWachtwoord(req.body.nieuw), req.gebruiker.id]);
    // De andere sessies eruit; deze blijft, anders log je jezelf uit.
    await wisSessies(c, req.gebruiker.id, req.sessie.hash);
    await c.audit.noteer(req, 'beveiliging.wachtwoord_gewijzigd');
    meld(req, 'wachtwoord');
    res.json({ ok: true });
  }));

  // ─── PASSKEYS ──────────────────────────────────────────────────────────────
  app.get('/api/passkeys', ingelogd, netjes(async (req, res) => {
    res.json({
      passkeys: await db.query(
        `SELECT id, naam, aangemaakt, laatst_gebruikt AS laatstGebruikt
           FROM passkeys WHERE gebruiker_id = ? ORDER BY aangemaakt`, [req.gebruiker.id]),
    });
  }));

  app.post('/api/passkeys/opties', herbevestigd, netjes(async (req, res) => {
    const opties = await passkeyRegistratieOpties(c, req.gebruiker);
    res.json({ id: uitdagingen.nieuw('passkey', { gebruikerId: req.gebruiker.id, uitdaging: opties.challenge }), opties });
  }));

  app.post('/api/passkeys', herbevestigd, netjes(async (req, res) => {
    const info = uitdagingen.lees(req.body?.id, 'passkey');
    if (!info || info.gebruikerId !== req.gebruiker.id) throw fout(400, 'Verlopen; begin opnieuw met het toevoegen.');
    await passkeyBewaar(c, req.gebruiker.id, info.uitdaging, req.body?.antwoord, nettNaam(req.body?.naam) ?? 'Passkey');
    uitdagingen.wis(req.body.id);
    await c.audit.noteer(req, 'beveiliging.passkey_toegevoegd');
    meld(req, 'passkey');
    res.json({ ok: true });
  }));

  app.delete('/api/passkeys/:id', herbevestigd, netjes(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw fout(404, 'Onbekende passkey.');
    const factoren = await factorenVan(c, req.gebruiker.id);
    if (!factoren.totp && factoren.passkeys <= 1) {
      throw fout(409, 'Dit is je enige tweede stap. Stel eerst een code-app of een andere passkey in.');
    }
    const r = await db.query('DELETE FROM passkeys WHERE id = ? AND gebruiker_id = ?', [id, req.gebruiker.id]);
    if (Number(r.affectedRows) !== 1) throw fout(404, 'Onbekende passkey.');
    await c.audit.noteer(req, 'beveiliging.passkey_verwijderd');
    meld(req, 'passkey_weg');
    res.json({ ok: true });
  }));

  // ─── CODE-APP (TOTP) ───────────────────────────────────────────────────────
  app.post('/api/beveiliging/totp-start', herbevestigd, netjes(async (req, res) => {
    const voorstel = await totpVoorstel(c, req.gebruiker.email);
    const id = uitdagingen.nieuw('totp', { gebruikerId: req.gebruiker.id, geheim: voorstel.geheim });
    res.json({ id, ...voorstel });
  }));

  app.post('/api/beveiliging/totp', herbevestigd, netjes(async (req, res) => {
    const info = uitdagingen.lees(req.body?.id, 'totp');
    if (!info || info.gebruikerId !== req.gebruiker.id) throw fout(400, 'Verlopen; begin opnieuw met het instellen.');
    if (!(await totpBewaar(c, req.gebruiker.id, info.geheim, req.body?.code))) {
      throw fout(400, 'Deze code klopt niet. Controleer de tijd op je telefoon en probeer de volgende code.');
    }
    uitdagingen.wis(req.body.id);
    await c.audit.noteer(req, 'beveiliging.totp_ingesteld');
    meld(req, 'totp');
    res.json({ ok: true });
  }));

  app.delete('/api/beveiliging/totp', herbevestigd, netjes(async (req, res) => {
    const factoren = await factorenVan(c, req.gebruiker.id);
    if (!factoren.totp) throw fout(404, 'Er is geen code-app ingesteld.');
    if (!factoren.passkeys) throw fout(409, 'Dit is je enige tweede stap. Voeg eerst een passkey toe.');
    await db.query('UPDATE gebruikers SET totp_geheim = NULL WHERE id = ?', [req.gebruiker.id]);
    await c.audit.noteer(req, 'beveiliging.totp_verwijderd');
    meld(req, 'totp_weg');
    res.json({ ok: true });
  }));

  app.post('/api/beveiliging/backup-codes', herbevestigd, netjes(async (req, res) => {
    const backupCodes = await zetBackupCodes(c, req.gebruiker.id);
    await c.audit.noteer(req, 'beveiliging.backupcodes_vernieuwd');
    meld(req, 'backupcodes');
    res.json({ backupCodes });
  }));
}
