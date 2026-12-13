#!/usr/bin/env python3
"""Maakt van de stembureaunamen in de EML-bestanden bruikbare stembureaus.

In een Telling staat een stembureau als één regel tekst:

    Stembureau Gemeentehuis Baarn ing Laanstraat 1 (postcode: 3743 BA)

Daaruit halen we de naam, de postcode en het soort stembureau. De postcode
geeft via de PDOK Locatieserver een punt, en het punt een buurt.

Drie dingen gaan daarbij niet vanzelf goed:

  - Vóór 2012/2014 staat er geen postcode in de naam. Dan nemen we de
    postcode van het stembureau met dezelfde naam in het dichtstbijzijnde
    andere jaar.
  - Niet elk stembureau zegt iets over de buurt waar het staat. Op een
    station stemmen forenzen uit de hele gemeente; een bijzonder stembureau
    in een zorginstelling is alleen voor bewoners. Die krijgen een eigen
    soort en tellen standaard niet mee in buurtcijfers.
  - Stembureau-id's zijn niet uniek en niet stabiel over de jaren. Wij
    nummeren zelf, per verkiezing.

Opgezochte postcodes staan in pijplijn/opgezocht/postcodes.json en horen in
git: een herbouw geeft dan dezelfde uitkomst en heeft geen netwerk nodig.

Gebruik:
    python3 pijplijn/stembureaus.py --zelftest
"""

import re
import sys
import urllib.parse

from gemeen import HIER, haal_json, lees_json, schrijf_json
from partijen import kaal

OPGEZOCHT = HIER / "opgezocht" / "postcodes.json"
LOCATIESERVER = "https://api.pdok.nl/bzk/locatieserver/search/v3_1/free"

_POSTCODE = re.compile(r"\(\s*postcode\s*:?\s*(\d{4})\s*([A-Za-z]{2})\s*\)", re.I)
_VOORVOEGSEL = re.compile(r"^(stembureau\s+)+", re.I)
_DAG = re.compile(r"\((maandag|dinsdag|woensdag)\)", re.I)

# Volgorde doet ertoe: de eerste regel die past bepaalt het soort.
SOORTEN = [
    ("brief", re.compile(r"briefstem", re.I)),
    ("station", re.compile(r"\bstation\b", re.I)),
    ("bijzonder", re.compile(r"bijzonder stem|drive[\s-]?(through|thru|in)|mobiel stem", re.I)),
    ("vervroegd", re.compile(r"\((maandag|dinsdag)\)", re.I)),
]
# Alleen een gewoon stembureau zegt iets over de buurt eromheen.
TELT_MEE_IN_BUURT = {"vast"}

TOELICHTING_SOORT = {
    "vast": "Gewoon stembureau",
    "station": "Stembureau op een station: kiezers uit de hele gemeente",
    "bijzonder": "Bijzonder stembureau (beperkte toegang of tijdelijke opzet)",
    "brief": "Briefstembureau",
    "vervroegd": "Vervroegd stemmen (maandag of dinsdag)",
}


def ontleed(naam_ruw):
    """'Stembureau X (postcode: 1234 AB)' → {'naam': 'X', 'postcode': '1234AB', 'soort': 'vast'}."""
    tekst = " ".join((naam_ruw or "").split())
    postcode = None
    gevonden = _POSTCODE.search(tekst)
    if gevonden:
        postcode = gevonden.group(1) + gevonden.group(2).upper()
        tekst = (tekst[:gevonden.start()] + tekst[gevonden.end():]).strip()
    naam = _VOORVOEGSEL.sub("", tekst).strip() or tekst
    soort = next((kenmerk for kenmerk, patroon in SOORTEN if patroon.search(naam)), "vast")
    return {"naam": naam, "postcode": postcode, "soort": soort}


def naamsleutel(naam):
    """Sleutel om hetzelfde stembureau in een ander jaar te herkennen.

    De dag van vervroegd stemmen en aanhalingstekens tellen niet mee:
    'Dorpshuis "De Furs"' en 'Dorpshuis de Furs' zijn hetzelfde gebouw.
    """
    return kaal(_DAG.sub("", naam or ""))


def is_leeg(bureau):
    """Een regel zonder één uitgebrachte stem is geen stembureau (bv. 'RESERVELIJST SB-Leden')."""
    return not ((bureau.get("geldig") or 0) + (bureau.get("blanco") or 0) + (bureau.get("ongeldig") or 0))


def vul_postcodes_aan(per_verkiezing):
    """Geeft stembureaus zonder postcode die van hetzelfde stembureau in een ander jaar.

    per_verkiezing: [(datum, [ontleed-uitkomsten])], wordt ter plekke aangevuld.
    Een aangevulde postcode krijgt 'postcode_afgeleid': True.
    """
    bekend = {}
    for datum, bureaus in per_verkiezing:
        for bureau in bureaus:
            if bureau["postcode"]:
                bekend.setdefault(naamsleutel(bureau["naam"]), []).append((datum, bureau["postcode"]))
    for datum, bureaus in per_verkiezing:
        for bureau in bureaus:
            if bureau["postcode"]:
                continue
            kandidaten = bekend.get(naamsleutel(bureau["naam"]))
            if kandidaten:
                # Het dichtstbijzijnde jaar: een stembureau kan verhuisd zijn.
                bureau["postcode"] = min(kandidaten, key=lambda k: abs(_dagen(k[0]) - _dagen(datum)))[1]
                bureau["postcode_afgeleid"] = True


def _dagen(datum):
    jaar, maand, dag = (int(d) for d in datum.split("-"))
    return jaar * 372 + maand * 31 + dag


class Postcodes:
    """Postcode → punt, met een opzoeklijst in git."""

    def __init__(self, pad=OPGEZOCHT, online=True):
        self.pad = pad
        self.online = online
        self.gegevens = lees_json(pad) if pad.exists() else {}
        self.gewijzigd = False

    def zoek(self, postcode):
        """Geeft {'punt': [lengte, breedte], 'straat', 'plaats', 'gemeente'} of None."""
        if postcode in self.gegevens:
            return self.gegevens[postcode]
        if not self.online:
            return None
        vraag = urllib.parse.urlencode({
            "q": postcode, "fq": "type:postcode", "rows": 1,
            "fl": "postcode,centroide_ll,straatnaam,woonplaatsnaam,gemeentecode",
        })
        docs = haal_json(f"{LOCATIESERVER}?{vraag}")["response"]["docs"]
        uitkomst = None
        if docs and docs[0].get("postcode") == postcode:
            lengte, breedte = re.match(r"POINT\(([\d.]+) ([\d.]+)\)", docs[0]["centroide_ll"]).groups()
            uitkomst = {
                "punt": [round(float(lengte), 5), round(float(breedte), 5)],
                "straat": docs[0].get("straatnaam"),
                "plaats": docs[0].get("woonplaatsnaam"),
                "gemeente": "GM" + docs[0]["gemeentecode"] if docs[0].get("gemeentecode") else None,
            }
        # Ook 'niet gevonden' onthouden, anders vraagt elke run het opnieuw.
        self.gegevens[postcode] = uitkomst
        self.gewijzigd = True
        return uitkomst

    def bewaar(self):
        if self.gewijzigd:
            schrijf_json(self.pad, dict(sorted(self.gegevens.items())))
            self.gewijzigd = False


def zelftest():
    gevallen = {
        "Stembureau Gemeentehuis Baarn ing Laanstraat 1 (postcode: 3743 BA)":
            ("Gemeentehuis Baarn ing Laanstraat 1", "3743BA", "vast"),
        "Stembureau Gebouw Elan (postcode: 3742SJ)": ("Gebouw Elan", "3742SJ", "vast"),
        "Stembureau Zorgcentrum Schoonoord": ("Zorgcentrum Schoonoord", None, "vast"),
        "Stembureau stembureau NS Station (postcode: 3743 KM)": ("NS Station", "3743KM", "station"),
        "Stembureau NS station (maandag) (postcode: 3743 KM)": ("NS station (maandag)", "3743KM", "station"),
        "Stembureau Sherpa (bijzonder stemlokaal) (postcode: 3744 MN)":
            ("Sherpa (bijzonder stemlokaal)", "3744MN", "bijzonder"),
        "Stembureau Drive through (Gemeentewerf) (postcode: 3741 MR)":
            ("Drive through (Gemeentewerf)", "3741MR", "bijzonder"),
        "Stembureau Gemeentehuis - briefstembureau (postcode: 3931 KK)":
            ("Gemeentehuis - briefstembureau", "3931KK", "brief"),
        "Stembureau De Camp (dinsdag) (postcode: 3931 AP)": ("De Camp (dinsdag)", "3931AP", "vervroegd"),
        "Stembureau Rest. Greenfield's ingang  Chopinln (postcode: 3741 GS)":
            ("Rest. Greenfield's ingang Chopinln", "3741GS", "vast"),
        # Een brandweerkazerne is geen station, een stationsweg evenmin.
        "Stembureau Gemeentehuis Baarn (Stationsweg) (postcode: 3743 EN)":
            ("Gemeentehuis Baarn (Stationsweg)", "3743EN", "vast"),
    }
    for ruw, (naam, postcode, soort) in gevallen.items():
        uit = ontleed(ruw)
        assert (uit["naam"], uit["postcode"], uit["soort"]) == (naam, postcode, soort), (ruw, uit)

    assert naamsleutel('Dorpshuis "De Furs"') == naamsleutel("Dorpshuis de Furs")
    assert naamsleutel("De Camp (dinsdag)") == naamsleutel("De Camp")
    assert is_leeg({"geldig": 0, "blanco": 0, "ongeldig": 0}) and not is_leeg({"geldig": 0, "blanco": 1})

    oud = ontleed("Stembureau Dorpshuis Lindehoeve")
    verhuisd_vroeg = ontleed("Stembureau Dorpshuis Lindehoeve (postcode: 1111 AA)")
    verhuisd_laat = ontleed("Stembureau Dorpshuis Lindehoeve (postcode: 2222 BB)")
    onbekend = ontleed("Stembureau Nergens")
    vul_postcodes_aan([
        ("2010-06-09", [oud, onbekend]),
        ("2012-09-12", [verhuisd_vroeg]),
        ("2023-11-22", [verhuisd_laat]),
    ])
    assert oud["postcode"] == "1111AA" and oud["postcode_afgeleid"], oud
    assert onbekend["postcode"] is None

    zonder_net = Postcodes(pad=HIER / "bestaat-niet.json", online=False)
    assert zonder_net.zoek("1234AB") is None and not zonder_net.gewijzigd
    print("stembureaus: zelftest geslaagd")


if __name__ == "__main__":
    if "--zelftest" in sys.argv:
        zelftest()
    else:
        print(__doc__)
