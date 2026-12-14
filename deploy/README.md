# De server

Eén site op één adres: nginx levert de schil en de openbare data uit, en bewaakt het
campagnedeel met een vraag aan de api.

De regel: alles wat openbaar is mag iedereen zien; alleen campagneplanning staat achter een
inlog. Alle uitslagen zijn dus openbaar, ook de voorkeurstemmen per kandidaat: dat zijn
officiële cijfers van de Kiesraad en ze staan in `data/`. Het campagnedeel is wat een partij
gebruikt om haar eigen campagne te plannen: de kansenkaart en de wijkduiding.

```
browser ─▶ proxy (TLS) ─▶ nginx ─┬─ /              de schil                    open
                                 ├─ /data/         openbare data               open
                                 ├─ /partij-data/  het campagnedeel per partij alleen na de poort
                                 └─ /api/          de api (Node) ─▶ MariaDB
```

| Map | Wat |
|---|---|
| `docker-compose.yml` | De diensten: `web` (nginx), `frontend` (bouwt de schil), `api`, `db`, en op verzoek `pijplijn` |
| `nginx/` | De configuratie van nginx: de poort, de rem op inloggen, de beveiligingskoppen |
| `api/` | Inloggen, het eigen account, mensen toelaten, en de poort (`/api/partijcheck`) |
| `frontend/`, `pijplijn/` | Dockerfiles |
| `rooktoets.sh` | Na een uitrol of update: controleert van buitenaf, alleen lezend, dat het openbare deel open is en het campagnedeel dicht |
| `UITROL.md` | Het draaiboek voor de uitrol |
| `toets_keten.sh` | Bouwt de hele stack met verzonnen gemeenten en toetst van buitenaf dat het campagnedeel dicht zit en de openbare data open is |

## Hoe de afscherming werkt

- **Wat erachter zit, en wat niet.** Achter de poort staat per partij de kansenkaart
  (`/partij-data/<gemeente>/<partij>/kansen.json`). De wijkduiding gebruikt datzelfde bestand
  naast het openbare wijkprofiel. De voorkeurstemmen staan er niet achter: die staan per
  raadsverkiezing in `/data/gemeenten/<gemeente>/kandidaten/<verkiezing>.json` en zijn zonder
  inlog te lezen, voor alle lijsten.
- **De poort.** Elk bestand onder `/partij-data/<gemeente>/<partij>/` gaat pas de deur uit
  nadat de api heeft gezegd dat deze sessie dat bestand mag hebben. Geen sessie: 401. Geen
  toegang tot deze gemeente of partij: 403. Is de api onbereikbaar, dan is het campagnedeel
  dicht (503); het openbare deel werkt door.
- **Een aangekondigde samenvoeging.** Gaan partijen samen verder, dan staat dat in de
  openbare data: in het manifest heeft de combinatie `onderdelen` en `vooruitblik: true`. De
  pijplijn maakt dan ook voor de combinatie een kansenkaart, uit de opgetelde uitslagen van
  de onderdelen. Wie aan een onderdeel is gekoppeld, mag die gezamenlijke kaart zien. Is een
  onderdeel zelf een gezamenlijke lijst, dan noemt het manifest bij de combinatie alleen de
  losse partijen; een koppeling aan die gezamenlijke lijst telt dan ook, mits al haar
  onderdelen in de combinatie opgaan. Verder gaat het niet:
  - de kaart van het andere onderdeel blijft dicht (403);
  - een koppeling aan de combinatie zelf geeft alleen de gezamenlijke kaart, niet die van de
    onderdelen;
  - een combinatie zonder `vooruitblik` (een optelsom die niet samengaat) heeft geen
    campagnedeel en is voor de poort een onbekende partij;
  - het is alleen kijken. Wie een onderdeel beheert, laat geen leden toe bij de combinatie of
    bij het andere onderdeel, en ziet niet wie daar is aangesloten. Iemand rechtstreeks aan de
    combinatie koppelen doet de platformbeheerder, wie alle partijen in de gemeente beheert,
    of wie de platformbeheerder als beheerder van de combinatie heeft aangewezen.

  De api leest de partijen per gemeente uit het manifest en ververst dat elke minuut. Is een
  manifest niet te lezen, dan blijft de laatst gelezen stand nog hooguit tien minuten gelden
  (`HOUDBAAR_MS` in `api/registerlib.mjs`): genoeg voor een pijplijn die net schrijft. Daarna,
  en als het manifest nooit gelezen is, geldt alleen de koppeling zelf: er gaat geen
  gezamenlijke kaart open en er is in die gemeente niemand uit te nodigen, tot het manifest
  weer te lezen is. Voor de lijst van gemeenten (`index.json`) geldt dezelfde grens; daarna
  meldt de api een fout in plaats van een oude lijst. Vervalt `vooruitblik`, dan is de
  gezamenlijke kaart binnen een minuut dicht voor de leden van de onderdelen. Staat er bij een
  partij een onderdeel dat geen geldig partij-id is, dan leest de api die partij zonder
  onderdelen. De regel voor wie een campagnedeel heeft staat op drie plekken en moet gelijk
  blijven: `heeft_campagnedeel` in `pijplijn/kansen.py`, `heeftCampagnedeel` in
  `api/registerlib.mjs` en `partijenMetDashboard` in `app/src/stores/sessie.ts`.
- **Eén schrijver, zonder netwerk.** Alleen de dienst `pijplijn` schrijft in het afgeschermde
  volume; nginx leest het alleen. Die dienst leest de openbare data, haalt niets op en draait
  zonder netwerk (`network_mode: "none"`): hij kan dus ook niets naar buiten sturen.
- **Geen aanmeldformulier.** Een account ontstaat alleen door een uitnodiging. De
  platformbeheerder wijst per gemeente en partij een beheerder aan; die nodigt alleen leden
  van de eigen partij uit en ziet alleen die.
- **Altijd een tweede stap.** Na het wachtwoord volgt een passkey, een code uit een app of
  een backup-code. Een nieuw account moet eerst een tweede stap instellen.
- **Wat de database bewaart.** Van sessies en eenmalige links alleen een hash; wachtwoorden
  met argon2id; het geheim van de code-app versleuteld met `SLEUTEL_SECRET`.
- **De schil verbergt alleen.** Menu's en knoppen volgen wat `/api/ik` zegt, maar of iemand
  iets krijgt of mag wijzigen beslist de api bij elk verzoek opnieuw. In `toegang` staat per
  koppeling één regel (`gemeente`, `partij`, `rol`; een lege partij is alle partijen), en
  daarachter per gemeente de gezamenlijke kaarten die uit die koppelingen volgen. Zo'n regel
  heeft dezelfde vorm, met `rol: "partij_lid"` en `viaOnderdelen`: de eigen partijen waar de
  toegang uit volgt. De beheerlijsten (wie heeft hier toegang, alle accounts,
  `scripts/gebruiker.mjs lijst`) tonen alleen de koppelingen zelf: dat is wat je kunt
  toekennen en intrekken.

## Uitrol in stappen

Het draaiboek eromheen (wat je vooraf beslist, wat je met de hand moet proberen, wat er bij
een nieuwe verkiezing gebeurt) staat in [UITROL.md](UITROL.md).

Nodig: Docker met compose, een proxy ervoor die TLS doet (Nginx Proxy Manager) en een
(sub)domein dat naar de server wijst.

1. **Code ophalen** en naar deze map gaan:

   ```bash
   git clone https://github.com/meijbaard/ElectionDashboard.git && cd ElectionDashboard/deploy
   ```

2. **Instellingen**: `cp .env.example .env` en vul in: het adres (`BASE_URL`), de
   databasewachtwoorden, `SLEUTEL_SECRET` en de mailserver. Bewaar `SLEUTEL_SECRET` ook
   buiten de server.

3. **Starten**:

   ```bash
   docker compose up -d --build --remove-orphans
   ```

   Het netwerk van de proxy heet standaard `proxy-network`; heet het anders, zet dan
   `PROXY_NETWERK` in `.env`.

4. **Proxy**: laat het domein wijzen naar de container `web`, poort 80, met een certificaat
   en "Force SSL". De proxy moet `X-Forwarded-For` meegeven (Nginx Proxy Manager doet dat
   vanzelf).

5. **Het campagnedeel vullen**: de kansenkaart per partij, uitgerekend uit de openbare data
   in `../data`. Er wordt niets opgehaald, dus het is seconden werk. Alleen de eerste keer
   duurt het langer, omdat Docker dan het image bouwt.

   ```bash
   docker compose --profile pijplijn run --rm --build pijplijn
   ```

   Herhaal dit na elke `git pull` die `data/` of `pijplijn/` wijzigt. De openbare data is na
   de pull meteen bijgewerkt; de kansenkaart wordt eruit berekend en volgt pas na dit
   commando.

   De voorkeurstemmen horen hier niet meer bij: die staan als openbare data in git. Draaide de
   pijplijn op deze server al met een eerdere versie, dan staan er nog twee resten die de
   site niet meer gebruikt: het volume `verkiezingsdashboard_pijplijn-cache` met de
   bronbestanden (± 370 MB, weg te halen met `docker volume rm verkiezingsdashboard_pijplijn-cache`)
   en per partij een `kandidaten.json` in het afgeschermde volume. Dat laatste bestand blijft
   achter de poort staan tot je het weghaalt.

6. **De eerste beheerder**:

   ```bash
   docker compose exec api node scripts/gebruiker.mjs beheerder <e-mailadres> "<naam>"
   ```

   Het script toont een link die één keer werkt. Open hem, kies een wachtwoord en stel
   een tweede stap in. Daarna nodig je anderen uit op de pagina Account.

7. **Controleren**: `bash rooktoets.sh https://<domein>` loopt van buitenaf na dat de site
   en de openbare data open zijn en het campagnedeel dicht, ook via omwegen. Het leest
   alleen en kan dus tegen de echte site. Met de hand: `https://<domein>/api/gezond` geeft `{"ok":true}`. Zonder in te loggen
   geeft `https://<domein>/data/gemeenten/baarn/kandidaten/GR2026.json` de voorkeurstemmen
   (openbaar) en `https://<domein>/partij-data/baarn/vvd/kansen.json` een 401 (het
   campagnedeel).

## Dagelijks beheer

```bash
docker compose exec api node scripts/gebruiker.mjs lijst               # alle accounts
docker compose exec api node scripts/gebruiker.mjs link <e-mailadres>   # nieuwe link, als mail niet werkt
docker compose exec api node scripts/gebruiker.mjs herstel <e-mailadres> # wachtwoord en tweede stap wissen
```

**Bijwerken** na een `git pull`: `docker compose up -d --build --remove-orphans`. Veranderde
er iets in `nginx/`, dan ook `docker compose restart web`: die map is een bind-mount en nginx
leest hem alleen bij het starten. Veranderde er iets in `data/` of `pijplijn/`, dan ook de
pijplijn opnieuw (stap 5), anders loopt de kansenkaart achter op de uitslagen. De landelijke
cijfers (`data/landelijk.json`) komen met de pull mee; de pijplijn leest ze vanzelf. Draai
daarna `bash rooktoets.sh https://<domein>`.

**Back-up** van de accounts (het wachtwoord blijft in de container):

```bash
docker compose exec db sh -c 'mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE"' > verkiezingen-$(date +%F).sql
```

De openbare data staat in git; het campagnedeel is met de pijplijn opnieuw te maken. Wat je
moet bewaren is deze dump en `.env`.

**fail2ban.** Inlogpogingen staan in `logs/login.log`, één regel per poging, zonder
query en zonder Referer. Een filter dat daarop past:

```
[Definition]
failregex = ^<HOST> \[[^\]]+\] "POST /api/(login|setup|toegang|wachtwoord-vergeten)\S* HTTP/[\d.]+" (401|429)
```

## Toetsen

```bash
bash deploy/toets_keten.sh
```

Bouwt dezelfde compose met verzonnen gemeenten (Voorbeeldstad, Proefdorp) op poort 8088
en vraagt van buitenaf, door nginx heen. Openbaar: de schil en de data zijn open, ook de
voorkeurstemmen, zonder sessie en met de api gestopt. Het campagnedeel: zonder sessie 401,
andere partij of gemeente 403, eigen partij 200, omwegen in het pad dicht, api gestopt 503.
De gezamenlijke kaart van een aangekondigde samenvoeging: een lid van een onderdeel krijgt
200 op de combinatie en 403 op het andere onderdeel, een lid van alleen de combinatie 403
op beide onderdelen, en een combinatie zonder vooruitblik gedraagt zich als een onbekende
partij.
En de grens ertussen: een afgeschermd bestand is nooit via `/data/` te halen, ook niet door
wie het via `/partij-data/` wel mag hebben. Alles wordt na afloop opgeruimd. CI draait dit
bij elke push.

De api-toetsen draaien zonder database voor de pure regels (`toegangslib.test.mjs`) en
voor de routes die toegang tonen of toekennen, met een nagebootste database
(`toegangsroutes.test.mjs`). Met een database draait ook de hele keten van uitnodiging tot
poort (`keten.test.mjs`):

```bash
docker run -d --name toetsdb -e MARIADB_RANDOM_ROOT_PASSWORD=1 -e MARIADB_DATABASE=verkiezingen_toets \
  -e MARIADB_USER=toets -e MARIADB_PASSWORD=<verzin-er-een> -p 127.0.0.1:3307:3306 mariadb:11.8.9
cd deploy/api && npm ci
TOETS_DB_HOST=127.0.0.1 TOETS_DB_PORT=3307 TOETS_DB_NAME=verkiezingen_toets TOETS_DB_USER=toets \
  TOETS_DB_PASSWORD=<dezelfde> node --test
```

De toets weigert een database zonder "toets" in de naam: hij maakt hem leeg.

## Lokaal de inlogpagina's ontwikkelen

Start de api los (met een `.env` als hierboven, `BASE_URL=http://localhost:5173` en
`COOKIE_SECURE=false`) en laat de ontwikkelserver van de schil ermee praten:

```bash
cd app && VERKIEZINGEN_API=http://127.0.0.1:3000 npm run dev
```

Met `MAIL_PROEFMAP=<map>` schrijft de api mail naar bestanden in plaats van te versturen.
