#!/usr/bin/env bash
# Alle toetsen van het project, in één keer. Een nieuwe toets hoort in deze
# lijst; wat hier niet staat, draait niet.
#
#   bash scripts/test.sh              de gewone toetsen (seconden)
#   bash scripts/test.sh --landelijk  ook de zetelberekening voor alle gemeenten
#                                     naast de officiële uitslag (een minuut;
#                                     vraagt de bronbestanden: pijplijn/ophalen.py)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== Pijplijn: zelftoetsen"
for script in ophalen eml partijen zetels gebieden stembureaus wijkprofiel bouwen controleren; do
  python3 -B "pijplijn/${script}.py" --zelftest
done

echo "== Data: sommen, vorm, zetels en de vergelijking met het oude dashboard"
if [ "${1:-}" = "--landelijk" ]; then
  python3 -B pijplijn/controleren.py --landelijk
else
  python3 -B pijplijn/controleren.py
fi

echo "== Afgeschermde uitvoer staat niet in git"
# Deze repo is openbaar: wat voor ingelogde partijen is, mag er nooit in belanden.
if [ -n "$(git ls-files -- afgeschermd 'pijplijn/.cache')" ]; then
  echo "FOUT: er staan bestanden onder afgeschermd/ of pijplijn/.cache/ in git:" >&2
  git ls-files -- afgeschermd 'pijplijn/.cache' >&2
  exit 1
fi
git check-ignore -q afgeschermd/proef.json || { echo "FOUT: afgeschermd/ staat niet in .gitignore" >&2; exit 1; }

echo "Alle toetsen geslaagd."
