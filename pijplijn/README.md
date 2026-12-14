# Pijplijn

Maakt van de officiële bestanden van de Kiesraad de data waar het dashboard op draait.
Python 3, alleen de standaardbibliotheek: er valt niets te installeren.

```bash
python3 pijplijn/ophalen.py        # EML-bestanden van data.overheid.nl naar pijplijn/.cache/ (± 370 MB, buiten git)
python3 pijplijn/bouwen.py         # schrijft data/: alle openbare data, ook de voorkeurstemmen per kandidaat
python3 pijplijn/landelijk.py      # schrijft data/landelijk.json: per verkiezing de stemmen per partij in heel Nederland
python3 pijplijn/controleren.py    # sommen, zetels, kandidaten, vergelijking met de bron
python3 pijplijn/kansen.py         # schrijft afgeschermd/: de kansenkaart per partij (buiten git)
bash scripts/test.sh               # alle toetsen
```

`bouwen.py` schrijft alle openbare data; `gebieden.py` en `wijkprofiel.py` kunnen hun eigen
bestand ook los verversen. De stemmen per kandidaat komen alleen van `bouwen.py`.
`landelijk.py` leest de bronbestanden in de cache en rekent alleen verkiezingen uit die nog
niet in `data/landelijk.json` staan (`--opnieuw` voor alles, `--alleen TK2025,GR2026` voor
een paar); een volle run duurt minuten. `kansen.py` leest `data/`, ook `landelijk.json`, en
draait dus daarna. Op de server draait alleen `kansen.py`: zonder netwerk en zonder cache,
op de `data/` uit git.

De Kiesraad heeft geen live-API. Na een verkiezing verschijnen de bestanden op
data.overheid.nl; dan volstaat een regel in `config/verkiezingen.json` en opnieuw
draaien.

## Een gemeente toevoegen

1. Zet de gemeente in `config/gemeenten.json` (CBS-code, kenmerk voor het adres, naam).
2. Draai `bouwen.py` en lees het dekkingsrapport in de uitvoer en in
   `data/gemeenten/<kenmerk>/manifest.json` (`dekking`).
3. Alleen wat de pijplijn niet zelf kan weten komt in `config/gemeenten/<kenmerk>.json`:
   de kleur van een lokale partij, een stembureau dat een ander soort of een andere
   buurt moet krijgen, of lokale partijen die hebben aangekondigd samen te gaan:

   ```json
   {
     "partijen": {"voorbaarn": {"kleur": "#FDB913"}},
     "stembureaus": [
       {"postcode": "1234AB", "wordt": {"soort": "station"}},
       {"naam": "Sporthal", "verkiezing": "GR2022", "wordt": {"buurt": "BU12340001"}}
     ],
     "samenvoegingen": [
       {"id": "samen-lokaal", "naam": "Samen Lokaal", "onderdelen": ["lokaal-belang", "dorpspartij"]}
     ]
   }
   ```

## Gezamenlijke lijsten en samenvoegingen

Partijen gaan samen en weer uit elkaar. In `manifest.json` staat daarom per partij en per
verkiezing bij welke lijsten ze hoort (`lijsten`): een eigen lijst (geen `via`), de
optelsom van haar partijen die apart meededen (`via: onderdelen`), of een plek op een
gezamenlijke lijst met anderen (`via: gezamenlijk`). Een gezamenlijke partij heeft
`onderdelen`: de partijen waaruit ze bestaat.

Dat een combinatie bestaat, betekent niet dat de partijen samengaan (ChristenUnie-SGP is
ook een optelsom). Een aangekondigde samenvoeging is een uitdrukkelijke keuze en heet in
het manifest `"vooruitblik": true`:

- **landelijk**: `"vooruitblik": true` bij de combinatie in `config/partijen.json`, naast
  haar `onderdelen`. Nu alleen bij `groenlinks-pvda`, dat daar ook de naam
  PRO (GroenLinks-PvdA) heeft;
- **lokaal**: `samenvoegingen` in `config/gemeenten/<kenmerk>.json`, zoals hierboven. `id`,
  `naam` en ten minste twee `onderdelen` (partij-id's uit het manifest) zijn verplicht;
  `kort` en `kleur` mogen erbij. De combinatie wordt een partij in het manifest. Doet ze
  later onder haar eigen naam mee en is dat haar `id`, dan krijgt die partij de onderdelen
  erbij en loopt de reeks door. Dat mag alleen bij een partij die nooit naast een van de
  onderdelen op het stembiljet stond: een samengevoegde partij doet niet naast haar eigen
  onderdelen mee. Anders is het `id` van een andere partij en zouden de leden van de
  onderdelen háár kansenkaart kunnen openen. Een fout in dit blok stopt de bouw.

Het veld beslist twee dingen: de combinatie krijgt een kansenkaart, ook waar haar partijen
bij de laatste raadsverkiezing nog apart meededen, en wie aan een onderdeel gekoppeld is
mag die kaart zien.

## Wat waar gebeurt

| Bestand | Taak |
|---|---|
| `ophalen.py` | Zoekt per verkiezing de EML-zips op via de CKAN-API en bewaart ze met checksum |
| `eml.py` | Leest EML: telling (510b), kandidatenlijsten (230b), resultaat (520), definitie (110a) |
| `bron.py` | Vindt bij een gemeente en verkiezing de juiste bestanden; vangt eigenaardigheden van de bron op |
| `partijen.py` | Lijstnaam → partij; landelijke partijen uit `config/partijen.json` (ook gezamenlijke lijsten en welke daarvan samengaan), lokale op naam |
| `zetels.py` | Zetelverdeling volgens de Kieswet, beide stelsels, lijstuitputting en (t/m 2017) lijstencombinaties |
| `stembureaus.py` | Naam, postcode en soort uit de stembureaunaam; postcode → punt (PDOK) |
| `gebieden.py` | Buurt- en wijkgrenzen (CBS via PDOK), vereenvoudigd voor de kaart; punt-in-vlak |
| `wijkprofiel.py` | CBS-kerncijfers per buurt, per indicator het nieuwste jaar dat gevuld is |
| `voorkeur.py` | Stemmen per kandidaat per stembureau, per raadsverkiezing en voor alle lijsten. Module van `bouwen.py`; uitvoer in `data/` |
| `bouwen.py` | Voegt alles samen en schrijft `data/` |
| `landelijk.py` | Per verkiezing de stemmen per landelijke partij in heel Nederland: de totaaltelling van de Kiesraad, bij raadsverkiezingen de optelsom van alle gemeenten. Uitvoer `data/landelijk.json` |
| `controleren.py` | Bewaakt dat de cijfers kloppen en dat er niets afgeschermds in `data/` staat |
| `kansen.py` | Kansenkaart per partij en buurt, uit de openbare data; voor een aangekondigde samenvoeging ook de zetels als één lijst. Uitvoer in `afgeschermd/` |

## Openbaar en afgeschermd

De regel: alles wat openbaar is mag iedereen zien; alleen campagneplanning staat achter
een inlog.

`data/` is openbaar en staat in git. Daar horen ook de voorkeurstemmen: officiële cijfers
van de Kiesraad. Per gemeente en per raadsverkiezing staat er een bestand
`data/gemeenten/<kenmerk>/kandidaten/<verkiezing>.json` (bijvoorbeeld `GR2026.json`) met
alle lijsten van die verkiezing en per kandidaat naam, woonplaats, stemmen, of hij of zij
gekozen is en de stemmen per stembureau. De stembureaus staan in dezelfde volgorde als in
`uitslagen.json`. In `manifest.json` heeft elke verkiezing met zo'n bestand het veld
`"kandidaten": true`; andere verkiezingen hebben het veld niet. Een raadsverkiezing
waarvan de telling geen stemmen per kandidaat bevat krijgt geen bestand; `bouwen.py` noemt
haar in de uitvoer en `controleren.py` meldt het.

`afgeschermd/gemeenten/<kenmerk>/<partij>/kansen.json` is voor ingelogde partijen: de
kansenkaart. Een partij krijgt er een als ze bij de laatste raadsverkiezing een eigen
lijst had, of als ze een `vooruitblik` heeft en haar onderdelen bij die verkiezing apart
meededen. Wie alleen op een gezamenlijke lijst stond krijgt er geen: die hoort bij de
lijst. Dezelfde regel staat op drie plekken en moet daar gelijk blijven:
`heeft_campagnedeel` in `kansen.py`, `partijenMetCampagnedeel` in
`deploy/api/registerlib.mjs` en `partijenMetDashboard` in `app/src/stores/sessie.ts`. De
wijkduiding op de site gebruikt dat bestand samen met het openbare wijkprofiel. De map
staat in `.gitignore` en `scripts/test.sh` faalt als er toch iets van in git belandt, of
als er een `kansen.json` onder `data/` staat. De cijfers in de kansenkaart zijn afgeleid
van openbare bronnen met openbare code; afgeschermd is het kant-en-klare instrument, niet
de data. Op de server schrijft de pijplijn de map in een volume dat alleen via de
inlogpoort te lezen is (`PIJPLIJN_AFGESCHERMD` wijst de plek aan).

De voorkeurstemmen stonden eerder als `kandidaten.json` in de afgeschermde map. Dat
bestand maakt de pijplijn niet meer; een exemplaar van een eerdere run mag weg.

De kansenkaart drukt elk onderdeel uit in stemmen die een buurt achterloopt op het eigen
gemiddelde van de partij in de gemeente; de opbouw staat bovenin `kansen.py` en op de
pagina zelf onder 'Zo is dit berekend'.

Het onderdeel **`mobilisatie`** heeft twee `scenarios` in stemmen. `gemiddelde`: de buurt
komt op de uitval van de gemeente (de extra thuisblijvers boven het gemeentegemiddelde maal
de aanhang); dat is hetzelfde getal als `stemmen`, en alleen dit telt mee in het potentieel
en de typering. `helft`: de buurt haalt de helft van haar thuisblijvers ten opzichte van de
Kamerverkiezing terug, met de aanhang van de partij (`0,5 × thuisblijvers × aanhang`). Dat
is een ijkpunt, geen verwachting, en verschuift de rangorde van de buurten niet.

Stembureaus verhuizen, en het onderdeel **`gat`** vergelijkt daarom alleen wat te
vergelijken is. Een buurt telt bij een landelijke verkiezing mee als ze daar en bij de
raadsverkiezing allebei een gewoon stembureau had, en evenveel. De omzetting van
landelijke aanhang in raadsstemmen wordt per landelijke verkiezing berekend over precies
die buurten (raadsaandeel gedeeld door landelijk aandeel, allebei over dezelfde buurten).
Per buurt is `verwacht` het gemiddelde, over de verkiezingen waarin de buurt meetelt, van
haar aandeel bij die verkiezing maal de omzetting van die verkiezing; `verkiezingen` zegt
hoeveel dat er zijn. Telt een buurt bij een verkiezing niet mee, dan staat dat bij haar
kanttekeningen ('Bij Provinciale Staten 2023 stonden hier 2 stembureaus, nu 1: …', of
'… stond hier geen stembureau: …') en is haar `zekerheid` hooguit beperkt: het gaat om de
cijfers van die buurt, en zonder (een deel van) het gat valt haar potentieel alleen lager
uit dan dat van de andere buurten. `gemeentecijfers.landelijk` en `.omzetting` zijn het
gewone gemiddelde over de landelijke verkiezingen van het aandeel en de omzetting, elk over
de vergelijkbare buurten van die verkiezing; de omzetting is dus niet de maatstaf gedeeld
door `landelijk`.

Het onderdeel **`landelijke_beweging`** legt de trend van een buurt naast die van de partij
in het hele land tussen dezelfde twee raadsverkiezingen, uit `data/landelijk.json`:
`hier` (de trend in procentpunt, gelijk aan `trend.punten`), `landelijk` (de landelijke
verschuiving in procentpunt), `verwacht` (het aandeel van toen in de buurt maal de
landelijke groeifactor) en `afwijking` (aandeel nu min verwacht, in procentpunt). Landelijk
is bij een raadsverkiezing het aandeel waar de partij op het stembiljet stond
(`aandeel_waar`). Voor een combinatie zou dat haar gemeenten dubbel tellen waar haar lijst
en die van een onderdeel naast elkaar stonden; daar is het de som van hun aandelen over
heel Nederland (`aandeel`), en dat staat als aanname bij de buurt. Leeg voor een lokale
partij, zonder trend, als de partij niet bij beide raadsverkiezingen in `landelijk.json`
staat of als het bestand ontbreekt. Ook leeg, met een aanname bij de buurt, als een
partij zonder onderdelen bij de ene raadsverkiezing in minder dan de helft zoveel
gemeenten een eigen lijst had als bij de andere (GroenLinks: 175 gemeenten in 2022, 22
in 2026): het landelijke verschil zegt dan vooral in welke gemeenten ze meedeed. De
Jaren-pagina past dezelfde regel toe (`vergelijkbaarLandelijk` in `app/src/lib/uitslag.ts`). `gemeentecijfers.landelijke_beweging` is hetzelfde voor
de gemeente, over dezelfde buurten als `gemeentecijfers.trend`. Het onderdeel is alleen
duiding en telt niet mee in winbaar, potentieel of typering.

Stemmen op een gezamenlijke lijst zijn niet van één partij. De kaart van een losse partij
rekent ze daarom nergens als haar eigen aandeel:

- **`gat`** (landelijke aanhang naast de raad) gebruikt per soort de laatste landelijke
  verkiezing, en alleen als de partij daar een eigen lijst had. Stond ze op een
  gezamenlijke lijst, dan valt die verkiezing af; er komt geen oudere voor in de plaats.
  Wat afviel staat in `gezamenlijk_landelijk` (`partij`, `naam`, `verkiezingen`), met de
  verwijzing naar de kaart van de combinatie, waar de vergelijking wel klopt.
- **`mobilisatie`**: was de laatste Kamerlijst gezamenlijk, dan is de aanhang het aandeel
  van die lijst in de buurt, verdeeld naar de stemmen van de partijen bij de
  raadsverkiezing daar. `aanhang_geschat` is dan `true` en de aanname staat bij de
  kanttekeningen van de buurt. Zo'n aanname hoort bij de rekenwijze en verlaagt de
  `zekerheid` niet; die gaat over de cijfers van de buurt zelf.
- **`trend`**: geen trend als de partij bij de vorige raadsverkiezing op een gezamenlijke
  lijst stond; de reden staat bij de kanttekeningen. De beweeglijkheid blijft, en legt
  partijen die toen één lijst deelden samen naast die lijst.

De kaart van een combinatie met `vooruitblik` (in Baarn `groenlinks-pvda`) rekent met de
optelsom van de onderdelen, per buurt met hun `bijdragen`, en heeft een blok
`samenvoeging`: de stemmen en officiële zetels van elk onderdeel, `zetels_apart`, en
`scenarios` met de zetels en marges als één lijst bij 100, 95, 90 en 85 procent behoud van
de opgetelde stemmen (`BEHOUD_PROCENT` in `kansen.py`). In een scenario vervangt één lijst
de lijsten van de onderdelen; de andere lijsten houden hun stemmen en wat verloren gaat,
gaat naar niemand. De optelsom is een bovengrens, geen verwachting, en zo staat het in
`toelichting`. Daarnaast staat `landelijk_behoud` (`van`, `naar`, `hier`, `landelijk`): bij
de laatste Kamerverkiezing waarin de onderdelen nog apart meededen (`van`) en de eerste
daarna met een eigen lijst (`naar`) het aandeel van de gezamenlijke lijst gedeeld door de
optelsom van de onderdelen, in de gemeente en in heel Nederland. Voor PRO is dat TK 2021 →
TK 2023; in Baarn 1,636, landelijk 1,447. Leeg zonder zo'n paar of zonder `landelijk.json`. `gemeentecijfers.zetels.aantal` is op die kaart de som van de zetels van de
onderdelen; de marges daarnaast komen uit het scenario met volledig behoud. Had de
combinatie bij de laatste raadsverkiezing al een eigen lijst (Woudenberg), dan is
`samenvoeging` leeg.

`opgezocht/postcodes.json` hoort in git: de opgezochte plek van elke stembureau-postcode.
Daardoor geeft een herbouw byte voor byte dezelfde data en kan die zonder netwerk
(`bouwen.py --zonder-netwerk`).

## Wat de controles bewaken

- Stembureaus tellen op tot het gemeentetotaal, kandidaten tot hun lijst, lijsten tot de
  geldige stemmen, in de bron en in de uitvoer.
- De berekende zetelverdeling is de officiële uitslag. Met `--landelijk` voor alle
  gemeenten: 1.370 van de 1.373 raadsverkiezingen (2014–2026) komen exact uit; de drie
  andere zijn door loting beslist.
- De cijfers van het oude, met de hand opgebouwde `totaal_stemuitslagen.csv` komen
  overeen met de nieuwe data.
- De kandidaatbestanden passen op de uitslag: dezelfde lijsten als in `uitslagen.json`
  (nummer, naam, stemmen, zetels) met de partij uit het manifest, kandidaten tellen op tot
  hun lijst, elke kandidaat telt over de stembureaus op tot zijn totaal, en per stembureau
  tellen de kandidaten van een lijst op tot de lijststemmen daar. Met de bronbestanden in
  de cache gaat elke kandidaat ook per stembureau naast de telling van de Kiesraad.
- Gekozenen: als het bestand zegt dat ze bekend zijn, heeft elke lijst er evenveel als
  zetels; anders is er niemand als gekozen aangeduid.
- Het manifest en de aanwezige bestanden spreken elkaar niet tegen: het veld `kandidaten`
  staat precies bij de verkiezingen waarvoor een bestand bestaat.
- Een `vooruitblik` staat alleen bij een partij die de optelsom is van ten minste twee
  partijen uit dezelfde gemeente, die zelf geen combinatie zijn, en haar optelsom bevat
  alleen lijsten van die partijen. Had ze bij een verkiezing een eigen lijst, dan had geen
  van haar onderdelen daar ook een eigen lijst.
- `data/landelijk.json` klopt in zichzelf: elke verkiezing staat in
  `config/verkiezingen.json`, met dezelfde soort, de bron is `totaaltelling` of `gemeenten`, per partij geldt
  stemmen ≤ `geldig_waar` ≤ `geldig`, de partijen samen hebben niet meer stemmen dan er
  geldig waren, en `aandeel` en `aandeel_waar` zijn de stemmen gedeeld door `geldig` en
  `geldig_waar` (op vijf decimalen). Ontbreekt het bestand, of een verkiezing uit
  `config/verkiezingen.json`, dan is dat een melding.
- Onder `data/` staat alleen wat de pijplijn daar hoort te schrijven. Een `kansen.json`,
  een map `afgeschermd`, een bestand met de inhoud van een kansenkaart of een onbekend
  bestand is een fout.

Ontbreekt de telling van een verkiezing in de cache, dan staat die verkiezing in het
dekkingsrapport (`verkiezingen_zonder_telling`) en ruimt `bouwen.py` een kandidaatbestand
van een eerdere bouw op. Past een telling niet op de stembureaus van de uitslag, dan stopt
de bouw met een fout voordat het manifest en de uitslagen van die gemeente zijn
geschreven.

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
  nummer. `voorkeur.py` zoekt gekozenen daarom op naam terug op de kandidatenlijst. Lukt
  dat bij één lijst niet sluitend, dan is in die verkiezing bij geen enkele lijst iemand
  als gekozen aangeduid (`heeft_gekozenen` is dan `false`).
- **Geen postcode in de naam** vóór 2012/2014: de plek komt dan van het stembureau met
  dezelfde naam in het dichtstbijzijnde jaar.
- **Een stembureau zegt waar gestemd is, niet waar de kiezer woont.** Stations,
  bijzondere stembureaus, briefstembureaus en vervroegd stemmen tellen niet mee in
  buurtcijfers. Een buurt zonder stembureau krijgt geen eigen cijfer, wel een verwijzing
  naar de buurt van het dichtstbijzijnde stembureau (`buurt_stemt_in`): een aanname, en
  zo wordt ze ook getoond.
