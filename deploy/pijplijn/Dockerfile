# De pijplijn op de server: maakt de afgeschermde uitvoer voor het partijdeel
# en schrijft die in een volume dat alleen via de inlogpoort te lezen is.
#
# Het image bevat alleen Python en een gewone gebruiker. De scripts en de
# openbare data komen uit de clone (alleen-lezen gemount), zodat na een
# `git pull` vanzelf de nieuwe versie draait.

FROM python:3.13.11-alpine3.23
RUN adduser -D -u 10001 pijplijn \
 && mkdir -p /cache /afgeschermd \
 && chown pijplijn:pijplijn /cache /afgeschermd
# De mappen bestaan hier al met de juiste eigenaar: een nieuw volume neemt
# die over, zodat de gewone gebruiker erin kan schrijven.
USER pijplijn
WORKDIR /werk
ENV PIJPLIJN_CACHE=/cache \
    PIJPLIJN_AFGESCHERMD=/afgeschermd \
    PYTHONDONTWRITEBYTECODE=1
# Bronbestanden ophalen (alleen wat nog niet in de cache staat), daarna de
# kansenkaart en de voorkeurstemmen.
CMD ["sh", "-c", "python3 -B pijplijn/ophalen.py && python3 -B pijplijn/kansen.py && python3 -B pijplijn/voorkeur.py"]
