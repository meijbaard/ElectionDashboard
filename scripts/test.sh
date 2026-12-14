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
for script in ophalen eml partijen zetels gebieden stembureaus wijkprofiel bouwen landelijk controleren kansen voorkeur; do
  python3 -B "pijplijn/${script}.py" --zelftest
done

echo "== Data: sommen, vorm, zetels en de vergelijking met het oude dashboard"
if [ "${1:-}" = "--landelijk" ]; then
  python3 -B pijplijn/controleren.py --landelijk
else
  python3 -B pijplijn/controleren.py
fi

echo "== Schil: rekenkernen (dezelfde zetelgevallen als de pijplijn)"
(cd app && node --test src/lib/*.test.ts)
# Typecontrole en bouwen vragen de afhankelijkheden; zonder `npm ci` slaan we ze
# hardop over in plaats van te doen alsof ze geslaagd zijn.
if [ -d app/node_modules ]; then
  echo "== Schil: typecontrole en bouwen"
  (cd app && npm run --silent build)
else
  echo "== Schil: typecontrole en bouwen OVERGESLAGEN (draai eerst: cd app && npm ci)"
fi

echo "== Api: regels, de grens tussen gemeenten en partijen, en de keten"
if [ -d deploy/api/node_modules ]; then
  (cd deploy/api && node --test)
  if [ -z "${TOETS_DB_HOST:-}" ]; then
    echo "   LET OP: de keten tegen een echte database is OVERGESLAGEN (zet TOETS_DB_HOST; zie deploy/README.md)"
  fi
else
  echo "== Api: OVERGESLAGEN (draai eerst: cd deploy/api && npm ci)"
fi

echo "== Afgeschermde uitvoer staat niet in git"
# Deze repo is openbaar: wat voor ingelogde partijen is, mag er nooit in belanden.
if [ -n "$(git ls-files -- afgeschermd 'pijplijn/.cache')" ]; then
  echo "FOUT: er staan bestanden onder afgeschermd/ of pijplijn/.cache/ in git:" >&2
  git ls-files -- afgeschermd 'pijplijn/.cache' >&2
  exit 1
fi
git check-ignore -q afgeschermd/proef.json || { echo "FOUT: afgeschermd/ staat niet in .gitignore" >&2; exit 1; }

# De bouwcontext van de schil is de hoofdmap: wat afgeschermd is mag ook niet in een image.
grep -qx 'afgeschermd' .dockerignore || { echo "FOUT: afgeschermd staat niet in .dockerignore" >&2; exit 1; }

echo "== De kansenkaart staat niet in de openbare data"
# data/ staat in git en is zonder inlog te lezen. De voorkeurstemmen horen daar
# (officiële cijfers); de kansenkaart is campagneplanning en blijft achter de inlog.
if [ -n "$(find data -name 'kansen.json' -print -quit)" ]; then
  echo "FOUT: er staat een kansen.json onder data/:" >&2
  find data -name 'kansen.json' >&2
  exit 1
fi

echo "Alle toetsen geslaagd. (De stack als geheel: bash deploy/toets_keten.sh)"
