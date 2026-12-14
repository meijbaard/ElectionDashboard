# Verkiezingsdashboard

> **In opbouw (tak `claude/kind-sagan-20sksa`).** Het dashboard wordt opnieuw opgezet:
> rechtstreeks op de officiële bestanden van de Kiesraad, voor elke gemeente dezelfde vorm,
> eerst Baarn en Woudenberg. De pijplijn, de data, de nieuwe site en de server staan er
> (`pijplijn/`, `data/`, `app/`, `deploy/`). Alles wat openbaar is mag iedereen zien: alle
> uitslagen, ook de voorkeurstemmen per kandidaat. Alleen het campagnedeel (kansenkaart en
> wijkduiding per partij) zit achter een inlog met een verplichte tweede stap.
> Tot de nieuwe site is uitgerold draait de oude pagina hieronder ongewijzigd door.

## Nieuwe opzet

| Map | Wat |
|---|---|
| `pijplijn/` | Haalt de Kiesraad-bestanden op, controleert ze en schrijft `data/`. Zie [pijplijn/README.md](pijplijn/README.md) |
| `data/` | De openbare data: per gemeente uitslagen per stembureau (2010–2026), voorkeurstemmen per kandidaat bij de raadsverkiezingen, partijen, buurtgrenzen en CBS-wijkprofiel |
| `afgeschermd/` | Het campagnedeel: de kansenkaart per partij, voor wie is ingelogd. **Nooit in git**: deze repo is openbaar |
| `app/` | De site: Vue 3 + Vite + TypeScript. Zie [app/README.md](app/README.md) |
| `deploy/` | De server: nginx, de api (inloggen, toegang tot het campagnedeel per gemeente en partij), MariaDB, docker compose. Zie [deploy/README.md](deploy/README.md) |
| `scripts/test.sh` | Alle toetsen; `deploy/toets_keten.sh` toetst de server als geheel |

Bronnen: Kiesraad (verkiezingsuitslagen, CC0), CBS (wijk- en buurtkaart, kerncijfers), PDOK.

```bash
python3 pijplijn/ophalen.py && python3 pijplijn/bouwen.py   # data opnieuw opbouwen
python3 pijplijn/landelijk.py                                # de landelijke optelsom (data/landelijk.json)
python3 pijplijn/kansen.py                                   # het campagnedeel (afgeschermd/, buiten git)
cd app && npm ci && npm run dev                              # de site lokaal bekijken
bash scripts/test.sh                                         # alle toetsen
bash deploy/toets_keten.sh                                   # de server als geheel (vraagt docker)
```

Wat er per versie veranderde: [WAT-IS-NIEUW.md](WAT-IS-NIEUW.md) (in gewone taal) en
[CHANGELOG.md](CHANGELOG.md) (technisch).

---

# Oude pagina: Verkiezingsdashboard Gemeente Baarn

Dit project bevat een interactief dashboard voor het analyseren van verkiezingsuitslagen in de gemeente Baarn. Het dashboard visualiseert de uitslagen per buurt op een kaart, berekent de mogelijke zetelverdelingen en biedt analyses over de samenwerking tussen politieke partijen.

_[Bekijk hier het live dashboard](https://www.markeijbaard.nl/electiondashboard/)_

---
## 📊 Functionaliteiten

Het dashboard bestaat uit drie hoofdonderdelen:

* **Interactieve Kaart**:
    * Toont de winnende partij per buurt voor een geselecteerde verkiezing.
    * Biedt de mogelijkheid om de stempercentages van een specifieke partij per buurt te visualiseren.
    * Door op een buurt te klikken, verschijnen gedetailleerde uitslagen voor die buurt.

* **Zetelverdeling**:
    * Berekent de zetelverdeling voor de gemeenteraadsverkiezingen op basis van de officiële uitslagen.
    * Genereert een voorspelling voor de gemeenteraadszetels op basis van de uitslagen van landelijke of provinciale verkiezingen.

* **Analyse GL/PvdA**:
    * Analyseert het effect van een samenwerking tussen GroenLinks en de PvdA op de zetelverdeling in historische gemeenteraadsverkiezingen.
    * Biedt een voorspelling voor de gecombineerde lijst voor de gemeenteraadsverkiezingen van 2026, gebaseerd op een synergie-effect dat is afgeleid uit landelijke verkiezingen.

---
## ⚙️ Technische Opzet

Het dashboard is gebouwd als een enkele HTML-pagina (`election_dashboard.md`) en maakt gebruik van de volgende technologieën:

* **Tailwind CSS**: Voor een moderne en responsieve opmaak.
* **Leaflet.js**: Voor de interactieve kaartvisualisaties.
* **JavaScript**: Voor het ophalen en verwerken van de verkiezingsdata en het dynamisch maken van de pagina.

De verkiezingsuitslagen worden ingeladen vanuit een CSV-bestand, terwijl de geografische data voor de buurten wordt ingeladen uit een GeoJSON-bestand.

---
## 🗂️ Data

Het project maakt gebruik van de volgende databronnen:

* **`totaal_stemuitslagen.csv`**: Een CSV-bestand met de gedetailleerde stemuitslagen per stembureau voor verschillende verkiezingen (gemeenteraad, Provinciale Staten en Tweede Kamer).
* **`baarn_buurten.geojson`**: Een GeoJSON-bestand met de geografische grenzen van de buurten in Baarn.
* **`stembureau.json`**: Een JSON-bestand dat stembureaus koppelt aan postcodes en buurten.
