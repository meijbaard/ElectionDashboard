# Toetsgegevens

Verzonnen gemeenten en partijen, in de vorm van de openbare data (`data/`). De
toetsen van de api en de ketentoets (`deploy/toets_keten.sh`) gebruiken deze
map in plaats van de echte data, zodat ze niets van een bestaande gemeente of
partij vastleggen.

- `data/` — het register: twee gemeenten, elk met partijen met en zonder partijdeel.

De afgeschermde bestanden voor de ketentoets maakt het toetsscript zelf, in een
tijdelijke map: een map die `afgeschermd` heet komt in deze repo nooit in git.
