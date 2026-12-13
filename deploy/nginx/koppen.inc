# Beveiligingskoppen, op elke locatie ingevoegd. In nginx vervangt één
# add_header in een location alle geërfde; daarom staat dit in een eigen
# bestand en niet één keer bovenaan.
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
# Geen Referer naar buiten: de kaarttegels komen van PDOK, en die hoeft niet
# te weten welke gemeente of partij iemand bekijkt.
add_header Referrer-Policy "no-referrer" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header Strict-Transport-Security "max-age=31536000" always;
# Scripts, stijlbladen en verbindingen alleen van het eigen adres. Twee
# uitzonderingen: de kaarttegels van PDOK (alleen als afbeelding), en
# style-attributen, die Vue en Leaflet op elementen zetten.
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: https://service.pdok.nl; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;
