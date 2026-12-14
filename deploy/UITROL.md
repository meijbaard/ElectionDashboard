# Draaiboek: de nieuwe site op de server

De uitrol in volgorde, met wat je bij elke stap moet zien. De commando's zelf staan in
[README.md](README.md) ("Uitrol in stappen"); hier staat wat eromheen hoort: wat je vooraf
beslist, hoe je controleert dat het goed staat, en wat je met de hand moet proberen omdat
het in een toets niet kan.

## 1. Vooraf beslissen

- **Het adres** (`BASE_URL` in `.env`). Kies het definitief: passkeys en het sessiecookie
  zijn eraan gebonden. Verander je het later, dan moet iedereen zijn passkey opnieuw
  aanmaken.
- **De naam** in mails en in de code-app (`PRODUCT_NAAM`).
- **De mailserver** (`SMTP_*`, `MAIL_FROM`). Zonder mail werkt de site wel, maar dan maak je
  elke uitnodiging met het script op de server (`scripts/gebruiker.mjs link`).
- **Van welke tak de server draait.** Advies: eerst van `claude/kind-sagan-20sksa`. Pas als
  de nieuwe site op het eigen adres werkt, gaat de tak met een pull request naar `main`.
  Tot dat moment blijven de oude site op `main` en `.github/workflows/pages.yml` zoals ze
  zijn: die workflow zet bij elke push naar `main` de hele repo op GitHub Pages.
- **Wat er daarna met de oude site gebeurt.** Twee mogelijkheden, allebei na de merge:
  - GitHub Pages uitzetten (Settings → Pages) en `.github/workflows/pages.yml` weghalen;
  - of de oude `index.html` vervangen door een pagina die doorverwijst naar het nieuwe adres,
    zodat oude links blijven werken. `pages.yml` blijft dan staan.

## 2. Uitrol

Volg "Uitrol in stappen" in [README.md](README.md). Wat je per stap moet zien:

| Stap | Goed als |
|---|---|
| `docker compose up -d --build --remove-orphans` | `docker compose ps` toont `web`, `api` en `db` als *running* (db *healthy*); `frontend` bouwt de site en stopt daarna (dat hoort zo) |
| Proxy (Nginx Proxy Manager) | Het adres opent met een geldig certificaat; `http://` stuurt door naar `https://` |
| Pijplijn (`--profile pijplijn run --rm --build pijplijn`) | Eindigt met per gemeente "kansenkaart voor N partijen" (Baarn 9, Woudenberg 6) |
| Eerste beheerder | De link uit het script opent de pagina om een wachtwoord te kiezen |

## 3. Controle van buitenaf

```bash
bash deploy/rooktoets.sh https://<adres>
```

Alleen lezen: het script maakt geen accounts, logt niet in en stuurt geen geheimen, dus het
kan gewoon tegen de echte site. Het kijkt of de site en de openbare data open zijn, of het
campagnedeel dicht zit (ook via omwegen met `../`, `%2e%2e` en hoofdletters), of de api
en de database gezond zijn, of de beveiligingskoppen er zijn en of `http` doorstuurt naar
`https`. Het eindigt met "N controles, 0 fout". Draai het na elke update opnieuw.

## 4. Met de hand proberen

Dit kon ik in de sandbox niet toetsen; de keten is wel getoetst met een nagebootste mail en
verzonnen accounts.

- [ ] **Mail**: nodig jezelf uit op een tweede adres. De mail komt aan (ook niet in spam), de
      link werkt één keer en daarna niet meer.
- [ ] **Wachtwoord vergeten**: de mail komt aan en de link werkt.
- [ ] **Tweede stap**: een code-app instellen en de backup-codes bewaren; één backup-code
      gebruiken en zien dat die daarna niet meer werkt.
- [ ] **Passkeys op echte apparaten**: een passkey op je telefoon én op je laptop; met
      beide inloggen.
- [ ] **Na een herstart** (`docker compose restart`): je bent nog ingelogd, of kunt gewoon
      opnieuw inloggen.
- [ ] **Partijen gescheiden**: maak een lid van één partij aan (bijvoorbeeld PvdA Baarn).
      Die ziet de eigen kansenkaart en die van PRO (GroenLinks-PvdA), en niet die van
      GroenLinks of een andere partij. In het adres een andere partij typen geeft "geen toegang".
- [ ] **fail2ban**: met het filter uit README.md een paar keer fout inloggen; je adres wordt
      geblokkeerd en komt na de ingestelde tijd vrij.
- [ ] **Back-up terugzetten**: maak de dump uit README.md en zet hem terug in een losse
      database (`docker run --rm mariadb:11.8.9 ...` of een tweede schema). Een back-up die
      je nooit hebt teruggezet is geen back-up.

## 5. Bij een nieuwe verkiezing

Niet op de server: de server haalt niets op en rekent alleen de kansenkaart. Zodra de
Kiesraad de bestanden op data.overheid.nl heeft gezet, zet je de verkiezing als regel in
`pijplijn/config/verkiezingen.json` (zie [pijplijn/README.md](../pijplijn/README.md)). Dan
lokaal (of in een Codespace), in de repo:

```bash
python3 -B pijplijn/ophalen.py
python3 -B pijplijn/bouwen.py
python3 -B pijplijn/landelijk.py
python3 -B pijplijn/controleren.py
bash scripts/test.sh
```

`landelijk.py` rekent alleen de nieuwe verkiezing uit (bij een raadsverkiezing ongeveer een
minuut). Controleer de uitslag van de nieuwe verkiezing in de site (`cd app && npm run dev`)
en commit `data/`. Op de server daarna:

```bash
git pull
docker compose up -d --build --remove-orphans
docker compose --profile pijplijn run --rm --build pijplijn
bash rooktoets.sh https://<adres>
```

`data/landelijk.json` komt met de pull mee; de pijplijn op de server leest het vanzelf.

## 6. Wat je moet bewaren

- `.env`, en `SLEUTEL_SECRET` daaruit ook los in een wachtwoordbeheerder. Raakt die waarde
  kwijt, dan werkt geen enkele code-app meer.
- De dump van de database (README.md, "Back-up").

De openbare data staat in git en het campagnedeel is met de pijplijn opnieuw te maken.
