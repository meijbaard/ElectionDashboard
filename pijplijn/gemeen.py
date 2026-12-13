"""Gedeelde hulpjes van de pijplijn: paden, netwerk en JSON.

Alleen de standaardbibliotheek, zoals de pijplijnen van Begrotingsblik: een
script moet op een kale server kunnen draaien zonder iets te installeren.
"""

import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

HIER = Path(__file__).resolve().parent
WORTEL = HIER.parent
CONFIG = HIER / "config"
# De bronbestanden zijn honderden megabytes en horen niet in git; wie een
# andere schijf wil gebruiken zet PIJPLIJN_CACHE.
CACHE = Path(os.environ.get("PIJPLIJN_CACHE", HIER / ".cache"))
DATA = WORTEL / "data"
# Wat hier komt te staan is voor ingelogde partijen en mag nooit in git of
# in een openbare map belanden; scripts/test.sh bewaakt dat.
AFGESCHERMD = Path(os.environ.get("PIJPLIJN_AFGESCHERMD", WORTEL / "afgeschermd"))

AGENT = "verkiezingsdashboard-pijplijn/1.0"


def lees_json(pad):
    with open(pad, encoding="utf-8") as f:
        return json.load(f)


def schrijf_json(pad, gegevens, compact=False):
    """Schrijft atomair: een afgebroken run laat geen half bestand achter."""
    pad = Path(pad)
    pad.parent.mkdir(parents=True, exist_ok=True)
    tijdelijk = pad.with_suffix(pad.suffix + ".tmp")
    with open(tijdelijk, "w", encoding="utf-8") as f:
        if compact:
            json.dump(gegevens, f, ensure_ascii=False, separators=(",", ":"))
        else:
            json.dump(gegevens, f, ensure_ascii=False, indent=1)
        f.write("\n")
    os.replace(tijdelijk, pad)


def haal(url, pogingen=4, timeout=120):
    """Haalt een URL op als bytes, met een paar herkansingen bij netwerkfouten."""
    wacht = 2
    for poging in range(1, pogingen + 1):
        try:
            verzoek = urllib.request.Request(url, headers={"User-Agent": AGENT})
            with urllib.request.urlopen(verzoek, timeout=timeout) as antwoord:
                return antwoord.read()
        except urllib.error.HTTPError as fout:
            # Een 4xx wordt bij herhaling niet beter; meteen melden.
            if 400 <= fout.code < 500 or poging == pogingen:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if poging == pogingen:
                raise
        time.sleep(wacht)
        wacht *= 2


def haal_json(url, **opties):
    return json.loads(haal(url, **opties).decode("utf-8"))


def gemeenten():
    return lees_json(CONFIG / "gemeenten.json")["gemeenten"]


def verkiezingen():
    return lees_json(CONFIG / "verkiezingen.json")["verkiezingen"]
