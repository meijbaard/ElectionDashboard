// Aanmelden: wachtwoord, dan de tweede stap. Een goed wachtwoord levert nooit
// meteen een sessie op.
//
//   POST /api/login                 e-mailadres + wachtwoord → ticket
//   POST /api/login/code            ticket + code uit de app of backup-code
//   GET  /api/login/passkey-opties  aanmelden met alleen een passkey
//   POST /api/login/passkey         ticket of losse uitdaging + passkey
//   POST /api/setup/…               eerste keer: de tweede stap instellen
//   POST /api/logout
//   POST /api/wachtwoord-vergeten   stuurt een link, zegt nooit of het adres bestaat
//   POST /api/toegang/token         bij welke uitnodiging of reset hoort deze link?
//   POST /api/toegang/wachtwoord    wachtwoord kiezen met die link

import {
  controleerWachtwoord, hashWachtwoord, wachtwoordBezwaar, sha256, nettNaam,
} from './lib.mjs';
import { cookieWisRegel } from './sessielib.mjs';
import { ipVan } from './tempolib.mjs';
import {
  fout, netjes, factorenVan, controleerCode, maakSessie, zetBackupCodes, wisSessies,
  totpVoorstel, totpBewaar, passkeyRegistratieOpties, passkeyBewaar,
  passkeyAanmeldOpties, passkeyControleer, maakToegangslink, leesToegangstoken, RESET_MINUTEN,
} from './inlogkern.mjs';
import { resetMail, beveiligingMail } from './maillib.mjs';

const TE_VEEL = 'Te veel pogingen; probeer het over een kwartier opnieuw.';
const ONJUIST = 'Onbekend e-mailadres of onjuist wachtwoord.';
const VERLOPEN = 'Verlopen; log opnieuw in.';

export function inlogRoutes(app, c) {
  const { db, tickets, uitdagingen } = c;

  // Ook bij een onbekend adres een hash narekenen: anders verraadt de
  // antwoordtijd welke adressen een account hebben.
  let nepHash = null;
  const nep = async () => (nepHash ??= await hashWachtwoord(`geen-account-${Math.random()}`));

  app.post('/api/login', netjes(async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const wachtwoord = req.body?.wachtwoord;
    if (!email || email.length > 190 || typeof wachtwoord !== 'string' || !wachtwoord || wachtwoord.length > 1000) {
      throw fout(400, 'Vul je e-mailadres en wachtwoord in.');
    }
    const ip = ipVan(req);
    if (c.slot.geblokkeerd({ naam: email, ip })) throw fout(429, TE_VEEL);

    const [g] = await db.query(
      'SELECT id, wachtwoord_hash FROM gebruikers WHERE email = ? AND actief = 1', [email]);
    // Nu het account bekend is ook zijn eigen teller, vóór de wachtwoordtoets.
    if (g && c.slot.geblokkeerd({ naam: email, ip, gebruikerId: g.id })) throw fout(429, TE_VEEL);

    const goed = await controleerWachtwoord(g?.wachtwoord_hash ?? await nep(), wachtwoord) && Boolean(g?.wachtwoord_hash);
    if (!goed) {
      c.slot.misser({ naam: email, ip, gebruikerId: g?.id ?? null });
      await c.audit.noteer(req, 'auth.login_mislukt', null,
        { stap: 'wachtwoord', reden: g ? 'wachtwoord_onjuist' : 'onbekend_account' }, { gebruikerId: g?.id ?? null });
      throw fout(401, ONJUIST);
    }
    c.slot.gelukt({ naam: email, gebruikerId: g.id });

    const factoren = await factorenVan(c, g.id);
    if (!factoren.totp && !factoren.passkeys) {
      // Nog geen tweede stap: die eerst instellen. Zonder kom je niet binnen.
      return res.json({ stap: 'setup', ticket: tickets.nieuw('setup', { gebruikerId: g.id }) });
    }
    const antwoord = { stap: 'tweede', kan: { code: factoren.totp || factoren.backupCodes > 0, passkey: factoren.passkeys > 0 } };
    const gegevens = { gebruikerId: g.id };
    if (factoren.passkeys) {
      antwoord.opties = await passkeyAanmeldOpties(c, g.id);
      gegevens.uitdaging = antwoord.opties.challenge;
    }
    antwoord.ticket = tickets.nieuw('tweede', gegevens);
    res.json(antwoord);
  }));

  app.post('/api/login/code', netjes(async (req, res) => {
    const { ticket, code } = req.body ?? {};
    const info = tickets.lees(ticket, 'tweede');
    if (!info) throw fout(401, VERLOPEN);
    const sleutel = `2fa:${info.gebruikerId}`;
    if (c.codeTeller.geblokkeerd(sleutel)) throw fout(429, TE_VEEL);

    const methode = await controleerCode(c, info.gebruikerId, code);
    if (methode === null) throw fout(401, VERLOPEN);
    if (!methode) {
      c.codeTeller.noteer(sleutel);
      await c.audit.noteer(req, 'auth.login_mislukt', null, { stap: 'code', reden: 'code_onjuist' }, { gebruikerId: info.gebruikerId });
      throw fout(401, 'Onjuiste code.');
    }
    tickets.wis(ticket);
    c.codeTeller.wis(sleutel);
    const sessie = await maakSessie(c, req, res, info.gebruikerId, methode);
    // Wie een backup-code gebruikt, hoort te weten hoeveel er nog zijn.
    if (methode === 'backupcode') sessie.backupCodesOver = (await factorenVan(c, info.gebruikerId)).backupCodes;
    res.json(sessie);
  }));

  app.get('/api/login/passkey-opties', netjes(async (req, res) => {
    const opties = await passkeyAanmeldOpties(c);
    res.json({ id: uitdagingen.nieuw('aanmelden', { uitdaging: opties.challenge }), opties });
  }));

  app.post('/api/login/passkey', netjes(async (req, res) => {
    const { id, ticket, antwoord } = req.body ?? {};
    // Een eigen teller per adres: mislukte passkeys horen bij geen naam.
    const rem = `pk:${ipVan(req)}`;
    if (c.codeTeller.geblokkeerd(rem)) throw fout(429, TE_VEEL);
    let uitdaging, vereist = null, ruimOp;
    if (ticket) {
      // Tweede stap na het wachtwoord: de passkey moet van dat account zijn.
      const info = tickets.lees(ticket, 'tweede');
      if (!info?.uitdaging) throw fout(401, VERLOPEN);
      ({ uitdaging } = info);
      vereist = info.gebruikerId;
      ruimOp = () => tickets.wis(ticket);
    } else {
      const info = uitdagingen.lees(id, 'aanmelden');
      if (!info) throw fout(401, 'Verlopen; probeer het opnieuw.');
      ({ uitdaging } = info);
      ruimOp = () => uitdagingen.wis(id);
    }
    const gebruikerId = await passkeyControleer(c, uitdaging, antwoord, vereist);
    if (gebruikerId == null) {
      c.codeTeller.noteer(rem);
      await c.audit.noteer(req, 'auth.login_mislukt', null, { stap: 'passkey', reden: 'niet_herkend' }, { gebruikerId: vereist });
      throw fout(401, 'Passkey niet herkend.');
    }
    ruimOp();
    res.json(await maakSessie(c, req, res, gebruikerId, 'passkey'));
  }));

  // ─── EERSTE KEER: DE TWEEDE STAP INSTELLEN ─────────────────────────────────
  // Met een setup-ticket: het wachtwoord klopte en het account had nog geen
  // tweede factor. Dat laatste wordt bij het vastleggen opnieuw getoetst: een
  // ticket van vijf minuten oud mag geen factor toevoegen aan een account dat
  // er intussen een heeft.
  async function setupTicket(req) {
    const info = tickets.lees(req.body?.ticket, 'setup');
    if (!info) throw fout(401, VERLOPEN);
    const [g] = await db.query('SELECT id, email, naam FROM gebruikers WHERE id = ? AND actief = 1', [info.gebruikerId]);
    if (!g) throw fout(401, VERLOPEN);
    const factoren = await factorenVan(c, g.id);
    if (factoren.totp || factoren.passkeys) throw fout(409, 'Dit account heeft al een tweede stap. Log opnieuw in.');
    return { info, gebruiker: g };
  }

  async function rondSetupAf(req, res, ticket, gebruiker, methode) {
    tickets.wis(ticket);
    const backupCodes = await zetBackupCodes(c, gebruiker.id);
    await c.audit.noteer(req, 'beveiliging.tweede_stap_ingesteld', null, { methode }, { gebruikerId: gebruiker.id });
    res.json({ ...(await maakSessie(c, req, res, gebruiker.id, `setup-${methode}`)), backupCodes });
  }

  app.post('/api/setup/totp-start', netjes(async (req, res) => {
    const { info, gebruiker } = await setupTicket(req);
    const voorstel = await totpVoorstel(c, gebruiker.email);
    info.totpGeheim = voorstel.geheim;
    res.json(voorstel);
  }));

  app.post('/api/setup/totp', netjes(async (req, res) => {
    const { info, gebruiker } = await setupTicket(req);
    if (!info.totpGeheim) throw fout(400, 'Begin opnieuw met het instellen van de code-app.');
    const sleutel = `2fa:${gebruiker.id}`;
    if (c.codeTeller.geblokkeerd(sleutel)) throw fout(429, TE_VEEL);
    if (!(await totpBewaar(c, gebruiker.id, info.totpGeheim, req.body?.code))) {
      c.codeTeller.noteer(sleutel);
      throw fout(400, 'Deze code klopt niet. Controleer de tijd op je telefoon en probeer de volgende code.');
    }
    await rondSetupAf(req, res, req.body.ticket, gebruiker, 'totp');
  }));

  app.post('/api/setup/passkey-start', netjes(async (req, res) => {
    const { info, gebruiker } = await setupTicket(req);
    const opties = await passkeyRegistratieOpties(c, gebruiker);
    info.uitdaging = opties.challenge;
    res.json({ opties });
  }));

  app.post('/api/setup/passkey', netjes(async (req, res) => {
    const { info, gebruiker } = await setupTicket(req);
    if (!info.uitdaging) throw fout(400, 'Begin opnieuw met het toevoegen van de passkey.');
    await passkeyBewaar(c, gebruiker.id, info.uitdaging, req.body?.antwoord, nettNaam(req.body?.naam) ?? 'Passkey');
    await rondSetupAf(req, res, req.body.ticket, gebruiker, 'passkey');
  }));

  // ─── UITLOGGEN ─────────────────────────────────────────────────────────────
  app.post('/api/logout', netjes(async (req, res) => {
    if (req.gebruiker) {
      if (req.body?.overal === true) await wisSessies(c, req.gebruiker.id);
      else await db.query('DELETE FROM sessies WHERE token_hash = ?', [req.sessie.hash]);
      await c.audit.noteer(req, 'auth.uitgelogd', null, req.body?.overal === true ? { overal: true } : null);
    }
    res.setHeader('Set-Cookie', cookieWisRegel(c.config.cookieVeilig));
    res.json({ ok: true });
  }));

  // ─── WACHTWOORD VERGETEN ───────────────────────────────────────────────────
  // Het antwoord is altijd hetzelfde, of het adres nu een account heeft of
  // niet. De mail gaat alleen naar een actief account dat al een wachtwoord
  // had; wie zijn uitnodiging nooit aannam, vraagt een nieuwe uitnodiging.
  app.post('/api/wachtwoord-vergeten', netjes(async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    if (!email || email.length > 190) throw fout(400, 'Vul je e-mailadres in.');
    const ip = ipVan(req);
    const antwoord = { ok: true, tekst: 'Als dit adres een account heeft, is er een mail met een link onderweg.' };
    if (c.resetTeller.geblokkeerd(`ip:${ip}`) || c.resetTeller.geblokkeerd(`e:${email}`)) return res.json(antwoord);
    c.resetTeller.noteer(`ip:${ip}`);
    c.resetTeller.noteer(`e:${email}`);

    const [g] = await db.query(
      'SELECT id, naam, email FROM gebruikers WHERE email = ? AND actief = 1 AND wachtwoord_hash IS NOT NULL', [email]);
    if (g && c.mail.ingesteld) {
      const link = await maakToegangslink(c, g.id, 'reset');
      await c.audit.noteer(req, 'auth.reset_gevraagd', null, null, { gebruikerId: g.id });
      // Niet wachten op de mailserver: het antwoord mag niet trager zijn voor
      // adressen die bestaan.
      c.mail.stuur({ naar: g.email, ...resetMail({ product: c.config.product, naam: g.naam, link, minuten: RESET_MINUTEN }) })
        .catch((e) => console.error('resetmail niet verstuurd:', e.message));
    }
    res.json(antwoord);
  }));

  // ─── WACHTWOORD KIEZEN MET EEN LINK ────────────────────────────────────────
  const ONGELDIG = 'Deze link is verlopen of al gebruikt. Vraag een nieuwe aan.';

  function remLinks(req) {
    const sleutel = `link:${ipVan(req)}`;
    if (c.linkTeller.geblokkeerd(sleutel)) throw fout(429, TE_VEEL);
    return sleutel;
  }

  app.post('/api/toegang/token', netjes(async (req, res) => {
    const sleutel = remLinks(req);
    const rij = await leesToegangstoken(c, req.body?.token);
    if (!rij) { c.linkTeller.noteer(sleutel); throw fout(404, ONGELDIG); }
    res.json({ doel: rij.doel, naam: rij.naam, email: rij.email });
  }));

  app.post('/api/toegang/wachtwoord', netjes(async (req, res) => {
    const sleutel = remLinks(req);
    const rij = await leesToegangstoken(c, req.body?.token);
    if (!rij) { c.linkTeller.noteer(sleutel); throw fout(404, ONGELDIG); }
    const bezwaar = wachtwoordBezwaar(req.body?.wachtwoord, rij.email);
    if (bezwaar) throw fout(400, bezwaar);

    // Eerst het token verbruiken, met de voorwaarde in de WHERE: van twee
    // gelijktijdige verzoeken met dezelfde link wint er één.
    const r = await db.query(
      'UPDATE toegangstokens SET gebruikt_op = NOW() WHERE token_hash = ? AND gebruikt_op IS NULL', [sha256(req.body.token)]);
    if (Number(r.affectedRows) !== 1) throw fout(404, ONGELDIG);
    await db.query('UPDATE gebruikers SET wachtwoord_hash = ? WHERE id = ?',
      [await hashWachtwoord(req.body.wachtwoord), rij.gebruikerId]);
    // Een nieuw wachtwoord maakt alle bestaande sessies ongeldig: wie een reset
    // doet omdat iemand anders binnen was, wil die ander er ook uit hebben.
    await wisSessies(c, rij.gebruikerId);
    await c.audit.noteer(req, 'auth.wachtwoord_ingesteld', null, { via: rij.doel }, { gebruikerId: rij.gebruikerId });
    if (rij.doel === 'reset' && c.mail.ingesteld) {
      c.mail.stuur({ naar: rij.email, ...beveiligingMail({ product: c.config.product, naam: rij.naam, soort: 'wachtwoord' }) })
        .catch((e) => console.error('melding niet verstuurd:', e.message));
    }
    res.json({ ok: true, email: rij.email });
  }));
}
