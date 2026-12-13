// De poort op de afgeschermde bestanden, en de gezondheidscheck.

import { netjes } from './inlogkern.mjs';
import { beoordeelPartijPad } from './toegangslib.mjs';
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
    const pad = req.headers['x-original-path'];
    const koppelingen = req.gebruiker.platformrol === 'admin' ? [] : await koppelingenVan(c.db, req.gebruiker.id);
    const oordeel = beoordeelPartijPad(typeof pad === 'string' ? pad : '', req.gebruiker, koppelingen);
    res.status(oordeel === 'open' ? 204 : 403).end();
  }));
}
