# De pijplijn op de server: rekent uit de openbare data de kansenkaart per
# partij uit en schrijft die in een volume dat alleen via de inlogpoort te
# lezen is. Dat is het campagnedeel; alle uitslagen, ook de voorkeurstemmen,
# zijn openbaar en staan al in data/.
#
# Het image bevat alleen Python en een gewone gebruiker. De scripts en de
# openbare data komen uit de clone (alleen-lezen gemount), zodat na een
# `git pull` vanzelf de nieuwe versie draait. Er wordt niets opgehaald: de
# dienst draait zonder netwerk (zie docker-compose.yml).

FROM python:3.13.11-alpine3.23
RUN adduser -D -u 10001 pijplijn \
 && mkdir -p /afgeschermd \
 && chown pijplijn:pijplijn /afgeschermd
# De map bestaat hier al met de juiste eigenaar: een nieuw volume neemt die
# over, zodat de gewone gebruiker erin kan schrijven.
USER pijplijn
WORKDIR /werk
ENV PIJPLIJN_AFGESCHERMD=/afgeschermd \
    PYTHONDONTWRITEBYTECODE=1
# Alleen de kansenkaart: het enige script dat in het afgeschermde volume
# schrijft, en het leest uitsluitend /werk/data.
CMD ["python3", "-B", "pijplijn/kansen.py"]
