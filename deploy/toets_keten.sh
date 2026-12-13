#!/usr/bin/env bash
# De ketentoets: de hele stack (nginx, api, database, schil) met verzonnen
# gemeenten, en dan van buitenaf, door nginx heen, toetsen dat het
# campagnedeel dicht zit voor wie er niet bij hoort (ook rond de gezamenlijke
# kaart van een aangekondigde samenvoeging) en dat de openbare data, ook de
# voorkeurstemmen, zonder inlog te lezen is. Wat hier slaagt, geldt
# voor de configuratie zoals die op de server draait: dezelfde compose,
# dezelfde nginx-map, dezelfde images.
#
#   bash deploy/toets_keten.sh
#
# Vraagt docker (met compose) en node 22. Laat niets achter: containers,
# volumes en de tijdelijke map worden na afloop opgeruimd.
#
# KETEN_EXTRA=<bestand>   een extra compose-bestand, voor een machine waar het
#                         bouwen iets bijzonders vraagt (een proxy bijvoorbeeld).
set -euo pipefail
cd "$(dirname "$0")"

POORT="${TOETS_POORT:-8088}"
MAP="$(mktemp -d)"
# nginx (een andere gebruiker in de container) moet de mappen kunnen lezen.
chmod 755 "$MAP"

# ─── verzonnen data ──────────────────────────────────────────────────────────
cp -r api/testdata/data "$MAP/data"
mkdir -p "$MAP/logs" "$MAP/mail"
# De voorkeurstemmen zijn openbaar: een kandidaatbestand in de vorm die de
# pijplijn schrijft, met verzonnen lijsten en kandidaten. Het staat hier en
# niet in api/testdata, omdat alleen deze toets het nodig heeft. De toets
# vraagt het op zonder sessie en zoekt de eerste naam terug (toets_keten.mjs).
mkdir -p "$MAP/data/gemeenten/voorbeeldstad/kandidaten"
cat > "$MAP/data/gemeenten/voorbeeldstad/kandidaten/GR2026.json" <<'JSON'
{"gemeente":"GM9001","verkiezing":"GR2026","voorkeurdrempel":{"procent":25,"stemmen":5.0},
 "heeft_namen":true,"heeft_gekozenen":true,
 "lijsten":[
  {"nr":1,"naam":"Lokaal Belang","partij":"lokaal-belang","stemmen":40,"zetels":2,"kandidaten":[
   {"nr":1,"naam":"A.B. (Anna) Voorbeeld","woonplaats":"Voorbeeldstad","stemmen":30,"gekozen":true,"met_voorkeur":false,"drempel_gehaald":true,"per_bureau":[18,12]},
   {"nr":2,"naam":"C. (Cor) Proefpersoon","woonplaats":"Voorbeeldstad","stemmen":10,"gekozen":true,"met_voorkeur":false,"drempel_gehaald":true,"per_bureau":[4,6]}]},
  {"nr":2,"naam":"Dorpspartij","partij":"dorpspartij","stemmen":20,"zetels":1,"kandidaten":[
   {"nr":1,"naam":"D. (Dina) Verzonnen","woonplaats":"Proefdorp","stemmen":20,"gekozen":true,"met_voorkeur":false,"drempel_gehaald":true,"per_bureau":[9,11]}]}
 ]}
JSON
# Elk afgeschermd bestand draagt zijn eigen merk: de toets weet zo van elk
# antwoord van wie het is. De namen zijn die van campagneplanning; een
# bestand met kandidaten hoort hier niet meer, dat is openbare data.
#
# samen-verder is in Voorbeeldstad een aangekondigde samenvoeging van Lokaal
# Belang en de Dorpspartij (api/testdata): de pijplijn maakt daar een
# gezamenlijke kaart voor, en de leden van de onderdelen mogen die zien.
# oud-verbond is een combinatie zonder vooruitblik. Daar maakt de pijplijn
# geen kaart voor; het bestand staat hier toch, om te toetsen dat de poort
# het dicht houdt en niet alleen het ontbreken ervan. Voor dorp-en-belang in
# Proefdorp (ook zonder vooruitblik) staat er niets, zoals op de server.
for deel in voorbeeldstad/lokaal-belang voorbeeldstad/dorpspartij proefdorp/lokaal-belang \
            voorbeeldstad/samen-verder voorbeeldstad/oud-verbond; do
  mkdir -p "$MAP/afgeschermd/gemeenten/$deel"
  for bestand in kansen planning; do
    printf '{"merk":"afgeschermd:%s/%s"}\n' "$deel" "$bestand" > "$MAP/afgeschermd/gemeenten/$deel/$bestand.json"
  done
done
# Wat er niet hoort maar er toch kan staan: geen .json, en een bestand naast de partijmappen.
echo 'afgeschermd:geen-json' > "$MAP/afgeschermd/gemeenten/voorbeeldstad/lokaal-belang/notities.txt"
echo '{"merk":"afgeschermd:los-bestand"}' > "$MAP/afgeschermd/gemeenten/voorbeeldstad/los.json"

# ─── instellingen: geheimen worden hier ter plekke verzonnen ─────────────────
geheim() { head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 40; }
cat > "$MAP/toets.env" <<ENV
BASE_URL=http://127.0.0.1:${POORT}
COOKIE_SECURE=false
PRODUCT_NAAM=Ketentoets
DB_NAME=verkiezingen_toets
DB_USER=toets
DB_PASSWORD=$(geheim)
DB_ROOT_PASSWORD=$(geheim)
SLEUTEL_SECRET=$(geheim)
MAIL_PROEFMAP=/tmp/mail
ENV

export ENV_BESTAND="$MAP/toets.env" OPENBARE_DATA="$MAP/data" LOGMAP="$MAP/logs"
export TOETS_AFGESCHERMD="$MAP/afgeschermd" TOETS_POORT="$POORT"
COMPOSE=(docker compose -p vd-ketentoets --env-file "$MAP/toets.env" -f docker-compose.yml -f docker-compose.toets.yml)
if [ -n "${KETEN_EXTRA:-}" ]; then COMPOSE+=(-f "$KETEN_EXTRA"); fi

opruimen() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "== De ketentoets is mislukt; de laatste regels van elke dienst:" >&2
    "${COMPOSE[@]}" logs --tail 30 2>&1 | sed 's/^/   /' >&2 || true
  fi
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  # De containers schreven als root in de logmap.
  rm -rf "$MAP" 2>/dev/null || docker run --rm -v "$MAP":/weg alpine:3.24.4 sh -c 'rm -rf /weg/* /weg/.[!.]*' >/dev/null 2>&1 || true
  rm -rf "$MAP" 2>/dev/null || true
  exit "$status"
}
trap opruimen EXIT

echo "== Ketentoets: nginx-configuratie"
docker run --rm --tmpfs /var/log/nginx-login -v "$PWD/nginx":/etc/nginx/conf.d:ro nginx:1.31.8-alpine nginx -t 2>&1 | sed 's/^/   /'

echo "== Ketentoets: de stack bouwen en starten"
"${COMPOSE[@]}" up -d --build --quiet-pull 2>&1 | tail -15 | sed 's/^/   /'

# Wachten tot de api door nginx heen antwoordt (migraties, database).
for poging in $(seq 1 60); do
  if curl -fsS -o /dev/null "http://127.0.0.1:${POORT}/api/gezond" 2>/dev/null; then break; fi
  if [ "$poging" -eq 60 ]; then echo "FOUT: de api kwam niet op" >&2; exit 1; fi
  sleep 2
done

echo "== Ketentoets: van buitenaf, door nginx heen"
KETEN_BASIS="http://127.0.0.1:${POORT}" KETEN_LOGMAP="$MAP/logs" \
KETEN_COMPOSE="$(printf '%s\n' "${COMPOSE[@]}")" \
  node toets_keten.mjs
