# Toetsgegevens

Verzonnen gemeenten en partijen, in de vorm van de openbare data (`data/`). De
toetsen van de api en de ketentoets (`deploy/toets_keten.sh`) gebruiken deze
map in plaats van de echte data, zodat ze niets van een bestaande gemeente of
partij vastleggen.

- `data/` — het register: twee gemeenten, elk met partijen met en zonder campagnedeel.

De ketentoets kopieert deze map naar een tijdelijke map en zet er daar een
openbaar bestand met verzonnen kandidaten bij (de voorkeurstemmen zijn openbare
data). De afgeschermde bestanden maakt het toetsscript ook zelf, in diezelfde
tijdelijke map: een map die `afgeschermd` heet komt in deze repo nooit in git.
