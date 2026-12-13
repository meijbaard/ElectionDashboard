# De server

Eén site op één adres: nginx levert de schil en de openbare data uit, en bewaakt het
partijdeel met een vraag aan de api.

```
browser ─▶ proxy (TLS) ─▶ nginx ─┬─ /              de schil                    open
                                 ├─ /data/         openbare data               open
                                 ├─ /partij-data/  uitvoer per partij          alleen na de poort
                                 └─ /api/          de api (Node) ─▶ MariaDB
```

| Map | Wat |
|---|---|
| `docker-compose.yml` | De diensten: `web` (nginx), `frontend` (bouwt de schil), `api`, `db`, en op verzoek `pijplijn` |
| `nginx/` | De configuratie van nginx: de poort, de rem op inloggen, de beveiligingskoppen |
| `api/` | Inloggen, het eigen account, mensen toelaten, en de poort (`/api/partijcheck`) |
| `frontend/`, `pijplijn/` | Dockerfiles |
| `toets_keten.sh` | Bouwt de hele stack met verzonnen gemeenten en toetst van buitenaf dat het partijdeel dicht zit |

## Hoe de afscherming werkt

- **De poort.** Elk bestand onder `/partij-data/<gemeente>/<partij>/` gaat pas de deur uit
  nadat de api heeft gezegd dat deze sessie dat bestand mag hebben. Geen sessie: 401. Geen
  toegang tot deze gemeente of partij: 403. Is de api onbereikbaar, dan is het partijdeel
  dicht (503); het openbare deel werkt door.
- **Geen aanmeldformulier.** Een account ontstaat alleen door een uitnodiging. De
  platformbeheerder wijst per gemeente en partij een beheerder aan; die nodigt alleen leden
  van de eigen partij uit en ziet alleen die.
- **Altijd een tweede stap.** Na het wachtwoord volgt een passkey, een code uit een app of
  een backup-code. Een nieuw account moet eerst een tweede stap instellen.
- **Wat de database bewaart.** Van sessies en eenmalige links alleen een hash; wachtwoorden
  met argon2id; het geheim van de code-app versleuteld met `SLEUTEL_SECRET`.
- **De schil verbergt alleen.** Menu's en knoppen volgen wat `/api/ik` zegt, maar of iemand
  iets krijgt of mag wijzigen beslist de api bij elk verzoek opnieuw.

## Uitrol in stappen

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

5. **Het partijdeel vullen** (± 370 MB aan bronbestanden van de Kiesraad, de eerste keer
   een paar minuten):

   ```bash
   docker compose --profile pijplijn run --rm --build pijplijn
   ```

   Herhaal dit na een nieuwe verkiezing of een wijziging in `pijplijn/`.

6. **De eerste beheerder**:

   ```bash
   docker compose exec api node scripts/gebruiker.mjs beheerder <e-mailadres> "<naam>"
   ```

   Het script toont een link die één keer werkt. Open hem, kies een wachtwoord en stel
   een tweede stap in. Daarna nodig je anderen uit op de pagina Account.

7. **Controleren**: `https://<domein>/api/gezond` geeft `{"ok":true}`; zonder in te loggen
   geeft `https://<domein>/partij-data/baarn/vvd/kansen.json` een 401.

## Dagelijks beheer

```bash
docker compose exec api node scripts/gebruiker.mjs lijst               # alle accounts
docker compose exec api node scripts/gebruiker.mjs link <e-mailadres>   # nieuwe link, als mail niet werkt
docker compose exec api node scripts/gebruiker.mjs herstel <e-mailadres> # wachtwoord en tweede stap wissen
```

**Bijwerken** na een `git pull`: `docker compose up -d --build --remove-orphans`. Veranderde
er iets in `nginx/`, dan ook `docker compose restart web`: die map is een bind-mount en nginx
leest hem alleen bij het starten.

**Back-up** van de accounts (het wachtwoord blijft in de container):

```bash
docker compose exec db sh -c 'mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE"' > verkiezingen-$(date +%F).sql
```

De openbare data staat in git; het partijdeel is met de pijplijn opnieuw te maken. Wat je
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
en vraagt van buitenaf, door nginx heen: openbaar open, zonder sessie 401, andere partij of
gemeente 403, eigen partij 200, omwegen in het pad dicht, api gestopt 503. Alles wordt na
afloop opgeruimd. CI draait dit bij elke push.

De api-toetsen draaien zonder database voor de pure regels, en met een database de hele
keten van uitnodiging tot poort:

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
