# Toetsgegevens

Verzonnen gemeenten en partijen, in de vorm van de openbare data (`data/`). De
toetsen van de api en de ketentoets (`deploy/toets_keten.sh`) gebruiken deze
map in plaats van de echte data, zodat ze niets van een bestaande gemeente of
partij vastleggen.

- `data/` — het register: twee gemeenten, elk met partijen met en zonder campagnedeel.

Bij de partijen horen drie combinaties, om de gezamenlijke kaart te toetsen:

| Gemeente | Combinatie | Onderdelen | Vooruitblik | Campagnedeel |
|---|---|---|---|---|
| Voorbeeldstad | `samen-verder` | `lokaal-belang`, `dorpspartij` | ja | ja: de leden van beide onderdelen zien de kaart |
| Voorbeeldstad | `oud-verbond` | `lokaal-belang`, `oude-partij` | nee | nee: `oude-partij` deed in 2026 niet meer mee |
| Proefdorp | `dorp-en-belang` | `lokaal-belang`, `dorpspartij` | nee | nee: dezelfde vorm als `samen-verder`, maar niet aangekondigd |

`toegangslib.test.mjs` legt vast wat het register uit deze map hoort te lezen; wie hier iets
verandert, ziet daar wat ervan afhangt.

De ketentoets kopieert deze map naar een tijdelijke map en zet er daar een
openbaar bestand met verzonnen kandidaten bij (de voorkeurstemmen zijn openbare
data). De afgeschermde bestanden maakt het toetsscript ook zelf, in diezelfde
tijdelijke map: een map die `afgeschermd` heet komt in deze repo nooit in git.
