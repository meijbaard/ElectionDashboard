#!/usr/bin/env python3
"""Haalt de EML-bestanden van de Kiesraad op van data.overheid.nl.

De Kiesraad heeft geen live-API: na elke verkiezing verschijnen de officiële
bestanden als zip in een dataset. Dit script vraagt per verkiezing aan de
CKAN-API welke bestanden er zijn, en bewaart de EML-zips in de cache (buiten
git). Een bestand dat er al staat wordt niet opnieuw opgehaald.

Gebruik:
    python3 pijplijn/ophalen.py            alles uit config/verkiezingen.json
    python3 pijplijn/ophalen.py GR2026     alleen deze verkiezing(en)
    python3 pijplijn/ophalen.py --zelftest
"""

import hashlib
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from gemeen import AGENT, CACHE, haal_json, lees_json, schrijf_json, verkiezingen

CKAN = "https://data.overheid.nl/data/api/3/action/package_show?id="


def is_eml_zip(bron):
    """Kiest de zips met EML-bestanden uit een dataset.

    De datasets bevatten daarnaast CSV-uitvoer en (GR 2022) de 'osv'-export;
    die zijn afgeleid van dezelfde EML en hebben we niet nodig.
    """
    url = (bron.get("url") or "").lower()
    naam = (bron.get("name") or "").lower()
    if not url.endswith(".zip"):
        return False
    return not any(woord in url or woord in naam for woord in ("csv", "osv"))


def bestandsnaam(url):
    return urllib.parse.unquote(url.rsplit("/", 1)[-1])


def download(url, doel):
    """Streamt naar schijf en geeft (grootte, sha256) terug."""
    doel.parent.mkdir(parents=True, exist_ok=True)
    tijdelijk = doel.with_suffix(doel.suffix + ".deel")
    som = hashlib.sha256()
    grootte = 0
    verzoek = urllib.request.Request(url, headers={"User-Agent": AGENT})
    with urllib.request.urlopen(verzoek, timeout=600) as antwoord, open(tijdelijk, "wb") as f:
        while True:
            blok = antwoord.read(1 << 20)
            if not blok:
                break
            f.write(blok)
            som.update(blok)
            grootte += len(blok)
    tijdelijk.replace(doel)
    return grootte, som.hexdigest()


def haal_verkiezing(verkiezing):
    map_ = CACHE / "bron" / verkiezing["id"]
    register_pad = map_ / "bestanden.json"
    register = lees_json(register_pad) if register_pad.exists() else {"bestanden": []}
    bekend = {b["naam"]: b for b in register["bestanden"]}

    dataset = haal_json(CKAN + verkiezing["dataset"])["result"]
    licentie = dataset.get("license_id")
    bestanden = []
    for bron in dataset["resources"]:
        if not is_eml_zip(bron):
            continue
        # De CKAN-registratie noemt soms http; de bestanden staan op https.
        url = bron["url"].replace("http://", "https://", 1)
        naam = bestandsnaam(url)
        doel = map_ / naam
        if doel.exists() and naam in bekend:
            bestanden.append(bekend[naam])
            print(f"  {verkiezing['id']}: {naam} staat er al")
            continue
        print(f"  {verkiezing['id']}: {naam} ophalen…", flush=True)
        grootte, som = download(url, doel)
        bestanden.append({"naam": naam, "url": url, "grootte": grootte, "sha256": som})
    if not bestanden:
        raise SystemExit(f"{verkiezing['id']}: geen EML-zip gevonden in dataset {verkiezing['dataset']}")
    schrijf_json(register_pad, {
        "verkiezing": verkiezing["id"],
        "dataset": verkiezing["dataset"],
        "dataset_url": "https://data.overheid.nl/dataset/" + verkiezing["dataset"],
        "licentie": licentie,
        "bestanden": bestanden,
    })
    return bestanden


def zelftest():
    assert is_eml_zip({"url": "https://x/EML_bestanden_GR2014.zip", "name": "Verkiezingsuitslag Gemeenteraad 2014"})
    assert is_eml_zip({"url": "https://x/Verkiezingsuitslag%20Tweede%20Kamer%202025%20%28Deel%201%29.zip", "name": "Deel 1"})
    assert not is_eml_zip({"url": "https://x/Verkiezingsuitslagen%20Gemeenteraad%202014%20%28CSV%20formaat%29.zip", "name": "CSV formaat"})
    assert not is_eml_zip({"url": "https://x/GR2022_osv4-3_2022-03-29T15.58.zip", "name": "Gegenereerde osv4-3 per gemeente (CSV)"})
    assert not is_eml_zip({"url": "https://x/GR2026.csv", "name": "CSV"})
    assert bestandsnaam("https://x/a%20b%20%28Deel%201%29.zip") == "a b (Deel 1).zip"
    print("ophalen: zelftest geslaagd")


def main(argumenten):
    if "--zelftest" in argumenten:
        return zelftest()
    gevraagd = set(argumenten)
    for verkiezing in verkiezingen():
        if gevraagd and verkiezing["id"] not in gevraagd:
            continue
        haal_verkiezing(verkiezing)


if __name__ == "__main__":
    main(sys.argv[1:])
