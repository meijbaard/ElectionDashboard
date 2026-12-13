# Changelog

Technisch logboek. In gewone taal: [WAT-IS-NIEUW.md](WAT-IS-NIEUW.md).

## 2.0.0 (in opbouw, tak `claude/kind-sagan-20sksa`)

De nieuwe opzet: het dashboard rechtstreeks op de bestanden van de Kiesraad, voor elke
gemeente dezelfde vorm, eerst Baarn en Woudenberg. De oude pagina (`index.html`, `assets/`,
de CSV en `stembureau.json`) blijft staan tot de nieuwe site is uitgerold.

### Pijplijn en data
- `pijplijn/`: leest EML (telling 510b, kandidatenlijsten 230b, resultaat 520) van
  data.overheid.nl en schrijft `data/` per gemeente; alleen de standaardbibliotheek.
- Verkiezingen: TK 2010–2025, GR 2014–2026, PS 2015–2023, EP 2014–2024.
- Zetelverdeling volgens de Kieswet in beide stelsels (grootste gemiddelden vanaf 19 zetels,
  grootste overschotten met de 75%-drempel daaronder). Nagerekend tegen de officiële uitslag
  van alle gemeenten: 1.370 van de 1.373 raadsverkiezingen 2014–2026 exact, de drie andere
  zijn door loting beslist.
- Stembureau → buurt via postcode (PDOK) en punt-in-vlak op de CBS-buurtgrenzen; CBS-kerncijfers
  per buurt. Bronfouten worden hersteld met een zichtbare aantekening, nooit stil.
- `controleren.py`: sommen, vorm, zetels en de vergelijking met de oude CSV (0 afwijkingen).

### Schil
- `app/`: Vue 3, vue-router, Pinia, Vite, TypeScript strict; Chart.js en Leaflet uit het eigen
  bouwsel, geen CDN. Pagina's: uitslag, kaart, door de jaren, zetels met simulator, wijkprofiel.
- Partijdeel: kansenkaart per buurt, voorkeurstemmen per kandidaat, wijkduiding.
- `/login` en `/account`: inloggen met tweede stap, uitnodiging en reset, eigen beveiliging,
  mensen toelaten, alle accounts en het logboek voor de platformbeheerder.

### Server
- `deploy/api/`: Express + MariaDB. Sessiecookie waarvan alleen de hash is opgeslagen,
  argon2id, verplichte tweede stap (passkey, TOTP, backup-codes), herbevestiging voor
  wijzigingen in de beveiliging, pogingslimieten, auditlog, migraties.
- Toegang per koppeling `(gemeente, partij of alle, beheerder of lid)`; alle SQL op die tabel
  staat in één module en een statische toets bewaakt dat.
- `deploy/nginx/`: `/partij-data/` achter `auth_request`; api weg betekent dicht (503).
  `Content-Security-Policy` met `script-src 'self'`, geen Referer naar buiten, een rem op
  inlogadressen, een loginlog voor fail2ban zonder query.
- `deploy/docker-compose.yml`: `web`, `frontend`, `api`, `db` en op verzoek `pijplijn`; alle
  images op een vaste versie.

### Toetsen
- `scripts/test.sh`: zelftoetsen van de pijplijn, de datacontroles, de rekenkernen en de bouw
  van de schil, de api (met een database: de hele keten), en dat niets afgeschermds in git staat.
- `deploy/toets_keten.sh`: de stack met verzonnen gemeenten, van buitenaf door nginx heen.
- `.github/workflows/ci.yml` draait beide bij elke push.
