// De poort op de afgeschermde bestanden, en de gezondheidscheck.

import { netjes } from './inlogkern.mjs';
import { beoordeelPartijPad, ontleedPartijPad } from './toegangslib.mjs';
import { koppelingenVan } from './koppelinglib.mjs';

export function poortRoutes(app, c) {
  // Voor compose en de uitrol: draait de api en bereikt hij de database?
  app.get('/api/gezond', netjes(async (req, res) => {
    await c.db.query('SELECT 1');
    res.json({ ok: true });
  }));

  // Nginx vraagt dit bij elke aanvraag van /partij-data/<gemeente>/<partij>/…
  // (auth_request) en geeft het pad mee dat hij daarna zou uitleveren.
  //   204  deze sessie mag dit bestand zien
  //   401  niet ingelogd
  //   403  ingelogd, maar dit is niet jouw gemeente of partij; of een pad dat
  //        de poort niet begrijpt
  // Dit adres is van buiten niet bereikbaar (nginx geeft daar 404): alleen de
  // interne subrequest komt hier, met koppen die nginx zelf heeft gezet.
  app.get('/api/partijcheck', netjes(async (req, res) => {
    if (!req.gebruiker) return res.status(401).end();
    const kop = req.headers['x-original-path'];
    const pad = typeof kop === 'string' ? kop : '';
    const koppelingen = req.gebruiker.platformrol === 'admin' ? [] : await koppelingenVan(c.db, req.gebruiker.id);
    // De partijen van de gemeente uit het pad, voor de gezamenlijke kaart
    // (toegangslib.mjs). Het register wordt alleen gevraagd naar een gemeente
    // waar dit account een koppeling heeft: alleen daar kan er iets uit
    // volgen, en zo laat een zelfbedacht pad de api geen bestanden zoeken.
    const doel = ontleedPartijPad(pad);
    const partijen = doel && koppelingen.some((k) => k.gemeente === doel.slug)
      ? await c.register.partijenVan(doel.slug) : [];
    const oordeel = beoordeelPartijPad(pad, req.gebruiker, koppelingen, partijen);
    res.status(oordeel === 'open' ? 204 : 403).end();
  }));
}
