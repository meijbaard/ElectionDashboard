// Mail: uitnodigingen, wachtwoordresets en meldingen over de beveiliging.
//
// Alleen platte tekst. Er komen namen in die mensen zelf hebben ingevuld; in
// een tekstmail kan daar niets mee gebeuren.
//
// DRIE STANDEN
//   SMTP_HOST gezet      versturen via die server.
//   MAIL_PROEFMAP gezet  elke mail als bestand in die map, niets de deur uit.
//                        Voor de toetsen en om de keten lokaal te proberen.
//   geen van beide       niet ingesteld. Wie dan iemand uitnodigt krijgt dat
//                        te horen; een link maken kan dan nog met
//                        scripts/gebruiker.mjs op de server zelf.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function maakMail(omgeving = process.env) {
  const product = omgeving.PRODUCT_NAAM || 'Verkiezingsdashboard';
  const van = omgeving.MAIL_FROM || '';

  if (omgeving.SMTP_HOST) {
    if (!van) throw new Error('MAIL_FROM ontbreekt in .env terwijl SMTP_HOST is gezet.');
    const nodemailer = (await import('nodemailer')).default;
    const poort = Number(omgeving.SMTP_PORT || 465);
    const transport = nodemailer.createTransport({
      host: omgeving.SMTP_HOST,
      port: poort,
      secure: omgeving.SMTP_SECURE ? omgeving.SMTP_SECURE !== 'false' : poort === 465,
      auth: omgeving.SMTP_USER ? { user: omgeving.SMTP_USER, pass: omgeving.SMTP_PASS } : undefined,
    });
    return {
      ingesteld: true,
      product,
      stuur: ({ naar, onderwerp, tekst }) => transport.sendMail({ from: van, to: naar, subject: onderwerp, text: tekst }),
    };
  }

  if (omgeving.MAIL_PROEFMAP) {
    const map = omgeving.MAIL_PROEFMAP;
    let nummer = 0;
    return {
      ingesteld: true,
      product,
      proefmap: map,
      async stuur({ naar, onderwerp, tekst }) {
        await mkdir(map, { recursive: true });
        nummer += 1;
        const naam = `${Date.now()}-${String(nummer).padStart(4, '0')}.json`;
        await writeFile(path.join(map, naam), JSON.stringify({ naar, onderwerp, tekst }, null, 1));
      },
    };
  }

  return {
    ingesteld: false,
    product,
    async stuur() { throw new Error('Mail is niet ingesteld (SMTP_HOST ontbreekt in .env).'); },
  };
}

// ─── DE TEKSTEN ──────────────────────────────────────────────────────────────

const slot = (product) => `\n\nDit bericht is automatisch verstuurd door ${product}.`;

export function uitnodigingMail({ product, naam, link, dagen, door }) {
  return {
    onderwerp: `Uitnodiging voor ${product}`,
    tekst: `Beste ${naam},\n\n${door ? `${door} heeft` : 'Er is'} een account voor je klaargezet bij ${product}: `
      + 'het afgeschermde deel met de analyses voor je partij.\n\n'
      + `Kies via deze link een wachtwoord. De link werkt één keer en is ${dagen} dagen geldig:\n\n${link}\n\n`
      + 'Bij je eerste aanmelding stel je een tweede stap in (een passkey of een code uit een app). '
      + 'Zonder die tweede stap kun je niet inloggen.\n\n'
      + `Verwachtte je deze uitnodiging niet? Dan hoef je niets te doen; zonder de link gebeurt er niets.${slot(product)}`,
  };
}

export function resetMail({ product, naam, link, minuten }) {
  return {
    onderwerp: `Nieuw wachtwoord voor ${product}`,
    tekst: `Beste ${naam},\n\nEr is een nieuw wachtwoord aangevraagd voor je account bij ${product}. `
      + `Via deze link kies je er een. De link werkt één keer en is ${minuten} minuten geldig:\n\n${link}\n\n`
      + 'Je tweede stap (passkey of code) blijft daarna gewoon nodig.\n\n'
      + `Heb je dit niet aangevraagd? Dan hoef je niets te doen; je wachtwoord blijft zoals het was.${slot(product)}`,
  };
}

export function toegangMail({ product, naam, waar, link }) {
  return {
    onderwerp: `Nieuwe toegang in ${product}`,
    tekst: `Beste ${naam},\n\nJe account bij ${product} heeft er toegang bij gekregen: ${waar}.\n\n`
      + `Je logt in zoals je gewend bent:\n\n${link}${slot(product)}`,
  };
}

const WIJZIGINGEN = {
  wachtwoord: 'Je wachtwoord is gewijzigd.',
  totp: 'De code-app voor je tweede stap is ingesteld of vervangen.',
  totp_weg: 'De code-app voor je tweede stap is verwijderd.',
  passkey: 'Er is een passkey aan je account toegevoegd.',
  passkey_weg: 'Er is een passkey van je account verwijderd.',
  backupcodes: 'Je backup-codes zijn vernieuwd; de oude werken niet meer.',
  herstel: 'Een beheerder heeft je tweede stap gewist, zodat je hem opnieuw kunt instellen.',
};

export function beveiligingMail({ product, naam, soort }) {
  return {
    onderwerp: `Wijziging in de beveiliging van je account bij ${product}`,
    tekst: `Beste ${naam},\n\n${WIJZIGINGEN[soort] ?? 'De beveiliging van je account is gewijzigd.'}\n\n`
      + 'Was jij dit? Dan hoef je niets te doen.\n'
      + `Was jij dit niet? Wijzig dan meteen je wachtwoord en neem contact op met de beheerder.${slot(product)}`,
  };
}
