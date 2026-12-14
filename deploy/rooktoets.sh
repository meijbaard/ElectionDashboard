#!/usr/bin/env bash
# Controle na een uitrol of update, van buitenaf, tegen het echte adres:
#
#   bash deploy/rooktoets.sh https://verkiezingen.voorbeeld.nl
#
# Alleen lezen: maakt geen accounts aan, logt niet in en stuurt geen geheimen.
# Daarom veilig tegen de productie. Het kijkt of het openbare deel open is, het
# campagnedeel dicht (ook via omwegen), en of de beveiligingskoppen er zijn.
# De grondige toets met accounts en partijen is deploy/toets_keten.sh; die
# draait tegen een eigen stack met verzonnen gemeenten, niet tegen de server.
#
# Uitvoer: één regel per controle; exitcode 1 als er iets fout is.
set -uo pipefail

ADRES="${1:-}"
if [[ -z "$ADRES" ]]; then
  echo "Gebruik: bash deploy/rooktoets.sh https://<domein>" >&2
  exit 2
fi
ADRES="${ADRES%/}"
GEMEENTE="${ROOKTOETS_GEMEENTE:-baarn}"
PARTIJ="${ROOKTOETS_PARTIJ:-vvd}"

fouten=0
aantal=0
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

ok()   { aantal=$((aantal + 1)); echo "ok    $1"; }
fout() { aantal=$((aantal + 1)); fouten=$((fouten + 1)); echo "FOUT  $1${2:+ ($2)}"; }

# haal <pad> [extra curl-opties]: zet status in $STATUS, koppen in $TMP/koppen, inhoud in $TMP/inhoud.
# --path-as-is: curl ruimt ../ anders zelf op, en juist die omwegen moeten bij nginx aankomen.
haal() {
  local pad="$1"; shift
  STATUS="$(curl -sS --path-as-is --max-time 20 -o "$TMP/inhoud" -D "$TMP/koppen" -w '%{http_code}' "$@" "$ADRES$pad" 2>"$TMP/fout")" || STATUS=000
}
kop() { grep -i "^$1:" "$TMP/koppen" | tail -1 | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'; }
# Een kansenkaart herken je aan deze velden; die mogen zonder inlog nergens in staan.
lekt() { grep -q '"gemeentecijfers"' "$TMP/inhoud" || grep -q '"typeringen"' "$TMP/inhoud"; }

echo "== Rooktoets tegen $ADRES"

haal /
if [[ "$STATUS" == 000 ]]; then
  echo "FOUT  $ADRES is niet bereikbaar: $(cat "$TMP/fout")"
  exit 1
fi
[[ "$STATUS" == 200 ]] && grep -q '<div id="app">' "$TMP/inhoud" && ok "de site laadt" || fout "de site laadt" "status $STATUS"
for k in content-security-policy x-content-type-options x-frame-options referrer-policy strict-transport-security; do
  [[ -n "$(kop "$k")" ]] && ok "beveiligingskop $k" || fout "beveiligingskop $k ontbreekt"
done
[[ "$(kop content-security-policy)" == *"script-src 'self'"* ]] && ok "scripts alleen van het eigen adres" || fout "CSP staat scripts van elders toe"
[[ ! "$(kop server)" =~ [0-9] ]] && ok "de server noemt zijn versie niet" || fout "de server noemt zijn versie" "$(kop server)"

haal /api/gezond
[[ "$STATUS" == 200 ]] && grep -q '"ok":true' "$TMP/inhoud" && ok "de api en de database zijn gezond" || fout "/api/gezond" "status $STATUS: $(head -c 120 "$TMP/inhoud")"
haal /api/ik
[[ "$STATUS" == 200 ]] && grep -q '"ingelogd":false' "$TMP/inhoud" && ok "zonder sessie zegt de api: niet ingelogd" || fout "/api/ik zonder sessie" "status $STATUS"

for pad in /data/index.json /data/landelijk.json "/data/gemeenten/$GEMEENTE/manifest.json" "/data/gemeenten/$GEMEENTE/uitslagen.json"; do
  haal "$pad"
  [[ "$STATUS" == 200 && "$(kop content-type)" == application/json* ]] && ok "openbaar: $pad" || fout "openbaar: $pad" "status $STATUS, $(kop content-type)"
done
haal /data/bestaat-niet.json
[[ "$STATUS" == 404 ]] && ok "ontbrekende data geeft 404" || fout "ontbrekende data geeft 404" "status $STATUS"

KAART="/partij-data/$GEMEENTE/$PARTIJ/kansen.json"
haal "$KAART"
[[ "$STATUS" == 401 ]] && ! lekt && ok "campagnedeel zonder inlog: 401" || fout "campagnedeel zonder inlog moet 401 zijn" "status $STATUS"
[[ "$(kop cache-control)" == *no-store* ]] && ok "een 401 wordt nergens bewaard" || fout "een 401 zonder no-store" "$(kop cache-control)"
haal "$KAART" -H 'Cookie: sessie=verzonnen'
[[ "$STATUS" == 401 ]] && ! lekt && ok "een verzonnen cookie helpt niet" || fout "verzonnen cookie" "status $STATUS"
haal /api/partijcheck
[[ "$STATUS" == 404 ]] && ok "de poortroute bestaat van buiten niet" || fout "/api/partijcheck is van buiten bereikbaar" "status $STATUS"

for pad in \
  "/PARTIJ-DATA/$GEMEENTE/$PARTIJ/kansen.json" \
  "/partij-data/$GEMEENTE/$PARTIJ/kansen.json%00" \
  "/data/../partij-data/$GEMEENTE/$PARTIJ/kansen.json" \
  "/data/../../afgeschermd/gemeenten/$GEMEENTE/$PARTIJ/kansen.json" \
  "/data/%2e%2e/%2e%2e/afgeschermd/gemeenten/$GEMEENTE/$PARTIJ/kansen.json" \
  "/assets/../../afgeschermd/gemeenten/$GEMEENTE/$PARTIJ/kansen.json" \
  "/partij-data/$GEMEENTE/x/%2e%2e/$PARTIJ/kansen.json" \
  "/partij-data/$GEMEENTE/$PARTIJ/kansen.json/" ; do
  haal "$pad"
  # Een onbekend adres geeft de site zelf (HTML, 200): dat is goed. Fout is alleen JSON of een kaart.
  ! lekt && ! [[ "$STATUS" == 200 && "$(kop content-type)" == application/json* ]] \
    && ok "omweg dicht: $pad" || fout "omweg open: $pad" "status $STATUS, $(kop content-type)"
done
haal "$KAART" -X PUT -H 'Content-Type: application/json' --data '{}'
[[ "$STATUS" -ge 400 ]] && ok "schrijven naar het campagnedeel kan niet" || fout "schrijven naar het campagnedeel" "status $STATUS"

# Met https: http hoort naar https door te sturen (dat doet de proxy, "Force SSL").
if [[ "$ADRES" == https://* ]]; then
  HTTP="http://${ADRES#https://}"
  code="$(curl -sS --max-time 20 -o /dev/null -w '%{http_code} %{redirect_url}' "$HTTP/" 2>/dev/null || echo 000)"
  [[ "$code" =~ ^30[1278]\ https:// ]] && ok "http stuurt door naar https" || fout "http stuurt niet door naar https" "$code"
else
  echo "--    geen https: de controle op doorsturen naar https slaat over"
fi

echo "== $aantal controles, $fouten fout"
[[ "$fouten" == 0 ]]
