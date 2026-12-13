# Verkiezingsdashboard

> **In opbouw (tak `claude/kind-sagan-20sksa`).** Het dashboard wordt opnieuw opgezet:
> rechtstreeks op de officiële bestanden van de Kiesraad, voor elke gemeente dezelfde vorm,
> eerst Baarn en Woudenberg. De pijplijn, de data en de nieuwe site staan er (`pijplijn/`,
> `data/`, `app/`), met een partijdeel (kansenkaart, voorkeurstemmen, wijkduiding) dat nog
> achter een inlog komt. Tot de nieuwe site is uitgerold draait de oude pagina hieronder
> ongewijzigd door.

## Nieuwe opzet

| Map | Wat |
|---|---|
| `pijplijn/` | Haalt de Kiesraad-bestanden op, controleert ze en schrijft `data/`. Zie [pijplijn/README.md](pijplijn/README.md) |
| `afgeschermd/` | Uitvoer voor ingelogde partijen. **Nooit in git**: deze repo is openbaar |
| `data/` | De openbare data: per gemeente uitslagen per stembureau (2010–2026), partijen, buurtgrenzen en CBS-wijkprofiel |
| `app/` | De site: Vue 3 + Vite + TypeScript. Zie [app/README.md](app/README.md) |
| `scripts/test.sh` | Alle toetsen |

Bronnen: Kiesraad (verkiezingsuitslagen, CC0), CBS (wijk- en buurtkaart, kerncijfers), PDOK.

```bash
python3 pijplijn/ophalen.py && python3 pijplijn/bouwen.py   # data opnieuw opbouwen
cd app && npm ci && npm run dev                              # de site lokaal bekijken
bash scripts/test.sh                                         # alle toetsen
```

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
