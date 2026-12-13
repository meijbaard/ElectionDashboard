// De audittrail: elke aanmelding en elke beheeractie een regel.
//
// Alleen toevoegen (tabel audit_log). Mag nooit een verzoek laten falen: wie
// het juiste wachtwoord en de juiste code gaf, moet binnenkomen, ook als het
// bijhouden mislukt. Elke fout wordt gelogd en verder genegeerd.
//
// WAT ER NIET IN MAG
//   Geen wachtwoorden, codes of tokens, ook geen mislukte: een verkeerd
//   getikt wachtwoord is vaak bijna het goede. Bij een onbekend account geen
//   ingetikte naam: dat veld vangt ook wachtwoorden die in het verkeerde vak
//   belanden.

import { ipVan } from './tempolib.mjs';

/** 24 maanden: lang genoeg om een vraag over vorig jaar na te gaan, niet
 *  langer, want de regels bevatten accounts en IP-adressen. */
export const AUDIT_BEWAAR_MAANDEN = 24;

export function maakAudit(db, log = console.error) {
  return {
    /** @param req     het verzoek (voor account en adres)
     *  @param actie   puntgescheiden, bv. 'beheer.koppeling_toegevoegd'
     *  @param doel    waar het over ging, als id's: 'gebruiker:12'
     *  @param details vrij object, wordt JSON
     *  @param opties  { gebruikerId, gemeenteId }: bij het inloggen is er nog
     *                 geen sessie, terwijl het juist dan uitmaakt om welk
     *                 account het ging. Een expliciete null ("onbekend
     *                 account") valt niet terug op wie er toevallig al is
     *                 ingelogd in deze browser. */
    async noteer(req, actie, doel = null, details = null, opties = {}) {
      try {
        const gebruikerId = 'gebruikerId' in opties ? opties.gebruikerId : (req.gebruiker?.id ?? null);
        await db.query(
          'INSERT INTO audit_log (gebruiker_id, gemeente_id, actie, doel, details, ip) VALUES (?, ?, ?, ?, ?, ?)',
          [gebruikerId, opties.gemeenteId ?? null, actie,
            doel == null ? null : String(doel).slice(0, 190),
            details ? JSON.stringify(details) : null,
            ipVan(req) || null]);
      } catch (e) { log('audit mislukt:', e.message); }
    },

    /** Wist regels ouder dan de bewaartermijn; geeft het aantal terug. */
    async ruimOp() {
      try {
        const r = await db.query('DELETE FROM audit_log WHERE tijd < NOW() - INTERVAL ? MONTH', [AUDIT_BEWAAR_MAANDEN]);
        return Number(r?.affectedRows ?? 0);
      } catch (e) {
        log('opruimen audit_log mislukt:', e.message);
        return 0;
      }
    },
  };
}
