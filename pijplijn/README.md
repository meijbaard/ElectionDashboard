# Pijplijn

Maakt van de officiële bestanden van de Kiesraad de data waar het dashboard op draait.
Python 3, alleen de standaardbibliotheek: er valt niets te installeren.

```bash
python3 pijplijn/ophalen.py        # EML-bestanden van data.overheid.nl naar pijplijn/.cache/ (± 370 MB, buiten git)
python3 pijplijn/bouwen.py         # schrijft data/
python3 pijplijn/controleren.py    # sommen, zetels, vergelijking met de bron
python3 pijplijn/kansen.py         # schrijft afgeschermd/: de kansenkaart per partij (buiten git)
python3 pijplijn/voorkeur.py       # schrijft afgeschermd/: voorkeurstemmen per kandidaat (buiten git)
bash scripts/test.sh               # alle toetsen
```

De Kiesraad heeft geen live-API. Na een verkiezing verschijnen de bestanden op
data.overheid.nl; dan volstaat een regel in `config/verkiezingen.json` en opnieuw
draaien.

## Een gemeente toevoegen

1. Zet de gemeente in `config/gemeenten.json` (CBS-code, kenmerk voor het adres, naam).
2. Draai `bouwen.py` en lees het dekkingsrapport in de uitvoer en in
   `data/gemeenten/<kenmerk>/manifest.json` (`dekking`).
3. Alleen wat de pijplijn niet zelf kan weten komt in `config/gemeenten/<kenmerk>.json`:
   de kleur van een lokale partij, of een stembureau dat een ander soort of een andere
   buurt moet krijgen:

   ```json
   {
     "partijen": {"voorbaarn": {"kleur": "#FDB913"}},
     "stembureaus": [
       {"postcode": "1234AB", "wordt": {"soort": "station"}},
       {"naam": "Sporthal", "verkiezing": "GR2022", "wordt": {"buurt": "BU12340001"}}
     ]
   }
   ```

## Wat waar gebeurt

| Bestand | Taak |
|---|---|
| `ophalen.py` | Zoekt per verkiezing de EML-zips op via de CKAN-API en bewaart ze met checksum |
| `eml.py` | Leest EML: telling (510b), kandidatenlijsten (230b), resultaat (520), definitie (110a) |
| `bron.py` | Vindt bij een gemeente en verkiezing de juiste bestanden; vangt eigenaardigheden van de bron op |
| `partijen.py` | Lijstnaam → partij; landelijke partijen uit `config/partijen.json`, lokale op naam |
| `zetels.py` | Zetelverdeling volgens de Kieswet, beide stelsels, lijstuitputting en (t/m 2017) lijstencombinaties |
| `stembureaus.py` | Naam, postcode en soort uit de stembureaunaam; postcode → punt (PDOK) |
| `gebieden.py` | Buurt- en wijkgrenzen (CBS via PDOK), vereenvoudigd voor de kaart; punt-in-vlak |
| `wijkprofiel.py` | CBS-kerncijfers per buurt, per indicator het nieuwste jaar dat gevuld is |
| `bouwen.py` | Voegt alles samen en schrijft `data/` |
| `controleren.py` | Bewaakt dat de cijfers kloppen |
| `kansen.py` | Kansenkaart per partij en buurt, uit de openbare data. Uitvoer in `afgeschermd/` |
| `voorkeur.py` | Stemmen per kandidaat per stembureau, uit de bronbestanden. Uitvoer in `afgeschermd/` |

## Openbaar en afgeschermd

`data/` is openbaar en staat in git. `afgeschermd/gemeenten/<kenmerk>/<partij>/` is voor
ingelogde partijen: `kansen.json` en `kandidaten.json`, voor elke partij met een eigen lijst
bij de laatste raadsverkiezing. Die map staat in `.gitignore` en `scripts/test.sh` faalt
als er toch iets van in git belandt. De cijfers erin zijn afgeleid van openbare bronnen
met openbare code; afgeschermd is het kant-en-klare instrument, niet de data. Op de server
schrijft de pijplijn de map in een volume dat alleen via de inlogpoort te lezen is
(`PIJPLIJN_AFGESCHERMD` wijst de plek aan).

De kansenkaart drukt elk onderdeel uit in stemmen die een buurt achterloopt op het eigen
gemiddelde van de partij in de gemeente; de opbouw staat bovenin `kansen.py` en op de
pagina zelf onder 'Zo is dit berekend'.

`opgezocht/postcodes.json` hoort in git: de opgezochte plek van elke stembureau-postcode.
Daardoor geeft een herbouw byte voor byte dezelfde data en kan die zonder netwerk
(`bouwen.py --zonder-netwerk`).

## Wat de controles bewaken

- Stembureaus tellen op tot het gemeentetotaal, kandidaten tot hun lijst, lijsten tot de
  geldige stemmen — in de bron en in de uitvoer.
- De berekende zetelverdeling is de officiële uitslag. Met `--landelijk` voor alle
  gemeenten: 1.370 van de 1.373 raadsverkiezingen (2014–2026) komen exact uit; de drie
  andere zijn door loting beslist.
- De cijfers van het oude, met de hand opgebouwde `totaal_stemuitslagen.csv` komen
  overeen met de nieuwe data.

## Bekende eigenaardigheden van de bron

- **Kiesgerechtigden per stembureau zijn onbruikbaar** (nul, een verdeelsleutel of het
  gemeentetotaal) omdat je in elk stembureau van je gemeente mag stemmen. Opkomst bestaat
  daarom alleen voor de gemeente als geheel.
- **Woudenberg GR 2022**: elk stembureau draagt het gemeentetotaal aan kiesgerechtigden,
  waardoor het bestand 84.624 meldt in plaats van 10.578. De pijplijn herstelt dat en
  zet er een aantekening bij.
- **Heemstede GR 2022**: de verkiezingsdefinitie vermeldt 1 zetel. Het aantal zetels komt
  daarom uit het aantal gekozenen.
- **Het resultaatbestand nummert gekozenen op volgorde van verkiezing**, niet op hun
  plaats op de lijst. Wie met voorkeurstemmen een ander voorbijgaat krijgt er een lager
  nummer. `voorkeur.py` zoekt gekozenen daarom op naam terug op de kandidatenlijst, en
  toont niemand als gekozen wanneer dat niet sluitend lukt.
- **Geen postcode in de naam** vóór 2012/2014: de plek komt dan van het stembureau met
  dezelfde naam in het dichtstbijzijnde jaar.
- **Een stembureau zegt waar gestemd is, niet waar de kiezer woont.** Stations,
  bijzondere stembureaus, briefstembureaus en vervroegd stemmen tellen niet mee in
  buurtcijfers. Een buurt zonder stembureau krijgt geen eigen cijfer, wel een verwijzing
  naar de buurt van het dichtstbijzijnde stembureau (`buurt_stemt_in`): een aanname, en
  zo wordt ze ook getoond.
