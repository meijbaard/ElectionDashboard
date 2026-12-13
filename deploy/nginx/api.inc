# Gedeeld door de locaties die naar de api gaan (zie default.conf).
#
# De naam `api` wordt bij elk verzoek opgezocht (resolver + variabele): zo
# start nginx ook als de api er nog niet is, en vindt hij hem terug na een
# herbouw. Zonder variabele zoekt nginx de naam één keer op, bij het starten.
resolver 127.0.0.11 valid=10s;
set $api http://api:3000;
proxy_pass $api;
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_set_header Host $host;
# De api gelooft alleen deze kop voor het adres van de bezoeker.
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;
# Alleen de poort mag deze kop vullen.
proxy_set_header X-Original-Path "";
proxy_connect_timeout 5s;
proxy_read_timeout 30s;
client_max_body_size 64k;
# Antwoorden van de api niet comprimeren: er staat nooit veel in, en zo kan
# de lengte van een antwoord niets verraden.
gzip off;
error_page 502 504 = @api_weg;
include /etc/nginx/conf.d/koppen.inc;
