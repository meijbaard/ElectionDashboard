# Changelog

Technisch logboek. In gewone taal: [WAT-IS-NIEUW.md](WAT-IS-NIEUW.md).

## 2.0.0 (in opbouw, tak `claude/kind-sagan-20sksa`)

De nieuwe opzet: het dashboard rechtstreeks op de bestanden van de Kiesraad, voor elke
gemeente dezelfde vorm, eerst Baarn en Woudenberg. De oude pagina (`index.html`, `assets/`,
de CSV en `stembureau.json`) blijft staan tot de nieuwe site is uitgerold.

### Openbaar en afgeschermd
- De regel: alles wat openbaar is mag iedereen zien; alleen campagneplanning staat achter
  een inlog.
- Voorkeurstemmen per kandidaat zijn openbare data (officiële cijfers van de Kiesraad). Ze
  stonden eerder per partij als `kandidaten.json` onder `afgeschermd/` en op een afgeschermde
  pagina; de pijplijn maakt dat bestand niet meer.
- Achter de inlog zit alleen het campagnedeel: de kansenkaart
  (`afgeschermd/gemeenten/<slug>/<partij>/kansen.json`) en de wijkduiding, die datzelfde
  bestand naast het openbare wijkprofiel legt.

### Kansenkaart: samenvoegingen
- Hersteld: een partij die landelijk op een gezamenlijke lijst stond (GroenLinks en PvdA bij
  TK 2023, TK 2025 en EP 2024) telde die hele lijst als haar eigen landelijke aanhang. Zo'n
  verkiezing telt voor de losse partij niet meer mee; de kaart verwijst naar de gezamenlijke
  kaart (`gezamenlijk_landelijk`). Bij de mobilisatie wordt de aanhang dan geschat naar de
  verhouding bij de raad in die buurt (`aanhang_geschat`).
- Hersteld: de vergelijking met landelijk rekende over ongelijke verzamelingen buurten. Nu
  per landelijke verkiezing, over de buurten die toen en nu evenveel stembureaus hadden;
  waar dat niet zo is staat een kanttekening en zakt de zekerheid. Ook trend, uitval en
  beweeglijkheid van de gemeente gaan over dezelfde buurten in beide verkiezingen.
- Vooruitblik op een samenvoeging: een partij met `"vooruitblik": true`
  (`pijplijn/config/partijen.json`, nu `groenlinks-pvda`, naam "PRO (GroenLinks-PvdA)") of een
  lokale samenvoeging (`"samenvoegingen"` in `pijplijn/config/gemeenten/<slug>.json`) krijgt
  een kansenkaart, ook waar de onderdelen apart meededen. Erbij het blok `samenvoeging`:
  zetels apart en als één lijst, en scenario's bij 100, 95, 90 en 85% behoud van de stemmen;
  per buurt de bijdrage van elk onderdeel.
- Toegang: een koppeling aan een onderdeel geeft ook de kaart van de vooruitblik-combinatie,
  niet die van het andere onderdeel. Dezelfde regel in `kansen.py`, `registerlib.mjs`,
  `toegangslib.mjs` en `app/src/lib/toegang.ts`.
- Openbaar: de zetelsimulator leest `?samen=<id>,<id>` uit het adres en heeft een knop per
  aangekondigde samenvoeging.

### Schommelingen uitsplitsen
- `Jaren.vue`: "Winst en verlies uitgesplitst" (verschil in stemmen = opkomsteffect +
  aandeeleffect, in hele stemmen die precies optellen; bij een buurt "door meer of minder
  stemmen in de stembureaus", want opkomst per buurt bestaat niet) en "Samen bewogen": per
  vergelijkbare buurt de verandering per partij, met de buurten samen als referentie, en de
  samenhang (Pearson r) per paar vanaf zes buurten, uitdrukkelijk als aanwijzing en niet als
  kiezersstroom.
- `Wijken.vue`: "Verschuiving van een partij" per buurt ten opzichte van de buurten samen,
  naast de CBS-kenmerken in het profiel.
- Rekenwerk in `uitslag.ts` (`ontleed`, `afgerond`, `veranderingPerBuurt`, `samenhang`) en
  `kleur.ts` (`middengrens`), met toetsen.

### Lokaal naast landelijk
- `pijplijn/landelijk.py` → `data/landelijk.json`: de landelijke stand per verkiezing. Kamer,
  Staten en Europa uit de totaaltelling van de Kiesraad (EML 510d; compleet, ook bij TK 2017,
  waar 107 gemeenten geen EML-telling hebben); raadsverkiezingen als optelsom van alle
  gemeenten, met `aandeel_waar` (aandeel waar de partij op het stembiljet stond). Partijen
  herkend met hetzelfde register als `bouwen.py`; rekent alleen ontbrekende verkiezingen uit.
- `controleren.py` kent `landelijk.json` (vorm, sommen, soort, ontbrekende verkiezingen).
- Openbaar (`Jaren.vue`): gestreepte landelijke lijn per gekozen partij en de tabel
  "Verschuiving hier en landelijk" (verwacht = aandeel toen × landelijke groeifactor). Geen
  vergelijking bij een raadsverkiezing als het aantal gemeenten waar de partij meedeed meer
  dan halveert (GroenLinks en PvdA gingen in 2026 grotendeels op in gezamenlijke lijsten).
- Campagnedeel: `landelijke_beweging` per buurt en voor de buurten samen (duiding, telt niet
  mee in het potentieel) en op een vooruitblik-kaart `samenvoeging.landelijk_behoud`: hoe de
  gezamenlijke lijst het bij de landelijke samenvoeging deed tegenover de losse partijen.

### Opkomst per buurt
- Openbaar (`Jaren.vue`): bij een gekozen buurt de geldige stemmen per verkiezing in haar
  gewone stembureaus; bij de hele gemeente de tabel "Raad tegenover Kamer per buurt" (laatste
  raad tegen de Kamerverkiezing ervóór), alleen vergelijkbaar bij evenveel stembureaus.
  Rekenwerk in `opkomstPerBuurt`, `raadEnKamer` en `stemmenInBuurt` (`app/src/lib/uitslag.ts`).
- Campagnedeel: `mobilisatie.scenarios` met "gemiddelde" (de buurt blijft niet vaker thuis dan
  de gemeente; telt mee in het potentieel) en "helft" (de helft van de thuisblijvers t.o.v.
  de Kamer komt terug; alleen ter duiding).
- De kansenkaart vergelijkt met de Kamerverkiezing vóór de laatste raad, niet met een latere.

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
- Voorkeurstemmen: per gemeente en raadsverkiezing `data/gemeenten/<slug>/kandidaten/<verkiezing>.json`
  met alle lijsten en per kandidaat de stemmen per stembureau; in `manifest.json` heeft zo'n
  verkiezing het veld `"kandidaten": true`.
- `controleren.py`: sommen, vorm, zetels en de vergelijking met de oude CSV (0 afwijkingen).
- `kansen.py`: de kansenkaart per partij, uit de openbare data; uitvoer in `afgeschermd/`.

### Schil
- `app/`: Vue 3, vue-router, Pinia, Vite, TypeScript strict; Chart.js en Leaflet uit het eigen
  bouwsel, geen CDN. Pagina's: uitslag, kaart, door de jaren, zetels met simulator,
  voorkeurstemmen per kandidaat, wijkprofiel. Allemaal openbaar.
- Campagnedeel (na inloggen): kansenkaart per buurt en wijkduiding.
- `/login` en `/account`: inloggen met tweede stap, uitnodiging en reset, eigen beveiliging,
  mensen toelaten, alle accounts en het logboek voor de platformbeheerder.

### Server
- `deploy/UITROL.md`: draaiboek voor de uitrol (beslissingen vooraf, controles, proeflijst
  met de hand, werkwijze bij een nieuwe verkiezing). `deploy/rooktoets.sh <adres>`:
  controle van buitenaf, alleen lezend, veilig tegen de productie.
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
- De dienst `pijplijn` draait alleen `kansen.py` op de openbare data en vult daarmee het
  afgeschermde volume. Hij haalt geen bronbestanden meer op, heeft geen cache-volume meer en
  draait zonder netwerk (`network_mode: "none"`).

### Toetsen
- `scripts/test.sh`: zelftoetsen van de pijplijn, de datacontroles, de rekenkernen en de bouw
  van de schil, de api (met een database: de hele keten), dat niets afgeschermds in git staat
  en dat er geen kansenkaart in de openbare data staat.
- `deploy/toets_keten.sh`: de stack met verzonnen gemeenten, van buitenaf door nginx heen. Ook:
  de voorkeurstemmen zijn zonder sessie te lezen, en een afgeschermd bestand is nooit via
  `/data/` te halen.
- `.github/workflows/ci.yml` draait beide bij elke push.
