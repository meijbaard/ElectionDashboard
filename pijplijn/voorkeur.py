#!/usr/bin/env python3
"""Voorkeurstemmen: wat elke kandidaat haalde, per stembureau.

Schrijft per partij die aan de laatste raadsverkiezing meedeed

    afgeschermd/gemeenten/<slug>/<partij>/kandidaten.json

met voor elke raadsverkiezing waaraan de partij meedeed de kandidaten van
haar lijst: naam, woonplaats, stemmen, of ze gekozen zijn, en hun stemmen per
stembureau. De stembureaus staan in dezelfde volgorde als in de openbare
uitslagen.json, zodat de schil ze aan buurt en lijststemmen kan koppelen
zonder dat hier iets dubbel wordt opgeslagen.

Anders dan de kansenkaart heeft dit de bronbestanden van de Kiesraad nodig
(pijplijn/ophalen.py): de openbare data bevat geen stemmen per kandidaat.

    python3 pijplijn/voorkeur.py            schrijft alle bestanden
    python3 pijplijn/voorkeur.py --zelftest
"""

import sys

import bron
import stembureaus as sb
from gemeen import AFGESCHERMD, DATA, gemeenten, lees_json, schrijf_json

# Kieswet P 15: een kandidaat is met voorkeurstemmen gekozen vanaf 25% van de
# kiesdeler; bij minder dan 19 zetels vanaf de helft.
DREMPEL_GROTE_RAAD, DREMPEL_KLEINE_RAAD = 25, 50


def volledige_naam(kandidaat):
    """'J.A. (Jan) de Vries': initialen, roepnaam als die bekend is, tussenvoegsel, achternaam."""
    voor = kandidaat.get("initialen") or ""
    if kandidaat.get("voornaam"):
        voor = f"{voor} ({kandidaat['voornaam']})" if voor else kandidaat["voornaam"]
    delen = [voor, kandidaat.get("tussenvoegsel"), kandidaat.get("achternaam")]
    return " ".join(d for d in delen if d) or "Onbekend"


def _naamsleutel(persoon, met_voornaam=False):
    delen = [persoon.get("initialen"), persoon.get("tussenvoegsel"), persoon.get("achternaam")]
    if met_voornaam:
        delen.append(persoon.get("voornaam"))
    return tuple((d or "").replace(" ", "").lower() for d in delen)


def plaats_gekozenen(gekozenen, kandidaten):
    """Zoekt de gekozenen van een lijst op naam terug op de kandidatenlijst.

    Het resultaatbestand nummert gekozenen in de volgorde van hun verkiezing,
    dus het nummer daar zegt niets over de plaats op de lijst. Geeft
    {plaats op de lijst: met voorkeurstemmen gekozen}, of None als niet elke
    gekozene precies één keer terug te vinden is: liever geen aanduiding dan
    de verkeerde kandidaat als gekozen tonen.
    """
    gevonden = {}
    for persoon in gekozenen:
        plaatsen = [nr for nr, k in kandidaten.items() if _naamsleutel(k) == _naamsleutel(persoon)]
        if len(plaatsen) > 1:
            plaatsen = [nr for nr in plaatsen if _naamsleutel(kandidaten[nr], True) == _naamsleutel(persoon, True)]
        if len(plaatsen) != 1 or plaatsen[0] in gevonden:
            return None
        gevonden[plaatsen[0]] = bool(persoon.get("met_voorkeur"))
    return gevonden


def lijn_bureaus_uit(telling, openbaar):
    """De stembureaus van de telling in de volgorde van de openbare uitslag.

    De pijplijn slaat lege regels over en houdt verder de volgorde van het
    bronbestand aan. Dat controleren we hier op de geldige stemmen: een
    kandidaat aan het verkeerde stembureau koppelen is erger dan stoppen.
    """
    ruw = [b for b in telling["stembureaus"] if not sb.is_leeg(b)]
    if len(ruw) != len(openbaar["stembureaus"]):
        raise ValueError(f"{len(ruw)} stembureaus in de telling, {len(openbaar['stembureaus'])} in de openbare uitslag")
    for bureau, bekend in zip(ruw, openbaar["stembureaus"]):
        geldig = bureau["geldig"] if bureau["geldig"] is not None else sum(l["stemmen"] for l in bureau["lijsten"])
        if geldig != bekend["geldig"]:
            raise ValueError(f"stembureau {bekend['naam']}: {geldig} geldige stemmen in de telling, {bekend['geldig']} in de openbare uitslag")
    return ruw


def stel_samen(lijstnrs, via, telling, raad, namen, openbaar):
    """De kandidaten van de lijst(en) van één partij in één raadsverkiezing."""
    bureaus = lijn_bureaus_uit(telling, openbaar)
    blok = openbaar.get("zetels") or {}
    procent = raad.get("voorkeurdrempel")
    if not procent and blok.get("aantal"):
        procent = DREMPEL_GROTE_RAAD if blok["aantal"] >= 19 else DREMPEL_KLEINE_RAAD
    drempel = blok["kiesdeler"] * procent / 100 if blok.get("kiesdeler") and procent else None

    lijsten = []
    gekozenen_bekend = bool(raad.get("heeft_resultaat")) and bool(namen)
    for lijst in telling["totaal"]["lijsten"]:
        if lijst["nr"] not in lijstnrs:
            continue
        per_bureau = {}
        for kolom, bureau in enumerate(bureaus):
            for regel in bureau["lijsten"]:
                if regel["nr"] == lijst["nr"]:
                    for kandidaat in regel["kandidaten"]:
                        per_bureau.setdefault(kandidaat["nr"], [0] * len(bureaus))[kolom] = kandidaat["stemmen"]
        bekend = (namen or {}).get(lijst["nr"], {}).get("kandidaten", {})
        gekozen = plaats_gekozenen(raad.get("gekozen", {}).get(lijst["nr"], []), bekend) if gekozenen_bekend else None
        openbare_lijst = next(l for l in openbaar["lijsten"] if l["nr"] == lijst["nr"])
        # Sluit het aantal teruggevonden gekozenen niet aan op de zetels van de lijst, dan klopt de koppeling niet.
        if gekozen is not None and openbare_lijst.get("zetels") is not None and len(gekozen) != openbare_lijst["zetels"]:
            gekozen = None
        if gekozen is None:
            gekozenen_bekend = False
            gekozen = {}
        kandidaten = []
        for kandidaat in lijst["kandidaten"]:
            persoon = bekend.get(kandidaat["nr"], {})
            kandidaten.append({
                "nr": kandidaat["nr"],
                "naam": volledige_naam(persoon) if persoon else f"Kandidaat {kandidaat['nr']}",
                "woonplaats": persoon.get("woonplaats"),
                "stemmen": kandidaat["stemmen"],
                "gekozen": kandidaat["nr"] in gekozen,
                "met_voorkeur": gekozen.get(kandidaat["nr"], False),
                "drempel_gehaald": drempel is not None and kandidaat["stemmen"] >= drempel,
                "per_bureau": per_bureau.get(kandidaat["nr"], [0] * len(bureaus)),
            })
        ingang = {
            "nr": lijst["nr"],
            "naam": openbare_lijst["naam"],
            "stemmen": lijst["stemmen"],
            "zetels": openbare_lijst.get("zetels"),
            "kandidaten": kandidaten,
        }
        if via:
            ingang["via"] = via
        lijsten.append(ingang)
    return {
        "voorkeurdrempel": {"procent": procent, "stemmen": round(drempel, 1) if drempel is not None else None},
        "heeft_namen": bool(namen),
        "heeft_gekozenen": gekozenen_bekend,
        "lijsten": lijsten,
    }


def partijen_met_dashboard(manifest):
    """Partijen met een eigen lijst bij de laatste raadsverkiezing: dezelfde als bij de kansenkaart."""
    raad = [v for v in manifest["verkiezingen"] if v["soort"] == "GR"]
    if not raad:
        return [], []
    laatste = raad[-1]["id"]
    return [p for p in manifest["partijen"] if laatste in p["lijsten"] and not p["lijsten"][laatste].get("via")], raad


def bouw():
    for gemeente in gemeenten():
        map_ = DATA / "gemeenten" / gemeente["slug"]
        manifest = lees_json(map_ / "manifest.json")
        uitslagen = lees_json(map_ / "uitslagen.json")["verkiezingen"]
        partijen, raad = partijen_met_dashboard(manifest)
        bronnen = {}
        for verkiezing in raad:
            telling = bron.telling(verkiezing["id"], gemeente["code"])
            if telling is None:
                raise SystemExit(f"{gemeente['naam']} {verkiezing['id']}: geen telling gevonden. Draai eerst pijplijn/ophalen.py.")
            bronnen[verkiezing["id"]] = (telling, bron.raad(verkiezing["id"], telling), bron.kandidatenlijst(verkiezing["id"], telling))
        for partij in partijen:
            per_verkiezing = {}
            for verkiezing in raad:
                ingang = partij["lijsten"].get(verkiezing["id"])
                if not ingang:
                    continue
                telling, gegevens_raad, namen = bronnen[verkiezing["id"]]
                per_verkiezing[verkiezing["id"]] = stel_samen(
                    set(ingang["nrs"]), ingang.get("via"), telling, gegevens_raad, namen, uitslagen[verkiezing["id"]])
            schrijf_json(AFGESCHERMD / "gemeenten" / gemeente["slug"] / partij["id"] / "kandidaten.json", {
                "gemeente": manifest["code"],
                "partij": {"id": partij["id"], "naam": partij["naam"]},
                "verkiezingen": per_verkiezing,
            }, compact=True)
        print(f"{gemeente['naam']}: voorkeurstemmen voor {len(partijen)} partijen, {len(raad)} raadsverkiezingen")


# --- zelftest: verzonnen lijst ---------------------------------------------

def zelftest():
    assert volledige_naam({"initialen": "J.A.", "voornaam": "Jan", "tussenvoegsel": "de", "achternaam": "Vries"}) == "J.A. (Jan) de Vries"
    assert volledige_naam({"initialen": "M.", "achternaam": "Bakker"}) == "M. Bakker"
    assert volledige_naam({}) == "Onbekend"

    def bureau(naam, geldig, a, b):
        return {"naam_ruw": naam, "geldig": geldig, "blanco": 0, "ongeldig": 0, "lijsten": [
            {"nr": 1, "stemmen": sum(a), "kandidaten": [{"nr": i + 1, "stemmen": s} for i, s in enumerate(a)]},
            {"nr": 2, "stemmen": sum(b), "kandidaten": [{"nr": i + 1, "stemmen": s} for i, s in enumerate(b)]}]}

    telling = {
        "totaal": {"lijsten": [
            {"nr": 1, "naam": "Lijst Roos", "stemmen": 300, "kandidaten": [{"nr": 1, "stemmen": 180}, {"nr": 2, "stemmen": 40}, {"nr": 3, "stemmen": 80}]},
            {"nr": 2, "naam": "Dorpsbelang", "stemmen": 200, "kandidaten": [{"nr": 1, "stemmen": 200}]}]},
        "stembureaus": [
            bureau("Dorpshuis", 300, [100, 30, 50], [120]),
            {"naam_ruw": "RESERVELIJST", "geldig": 0, "blanco": 0, "ongeldig": 0, "lijsten": []},
            bureau("School", 200, [80, 10, 30], [80]),
        ],
    }
    openbaar = {
        "zetels": {"aantal": 5, "kiesdeler": 100.0},
        "lijsten": [{"nr": 1, "naam": "Lijst Roos", "zetels": 2}, {"nr": 2, "naam": "Dorpsbelang", "zetels": 3}],
        "stembureaus": [{"naam": "Dorpshuis", "geldig": 300}, {"naam": "School", "geldig": 200}],
    }
    # Het resultaat noemt de gekozenen op naam, in de volgorde van verkiezing: Dijk (plaats 3) vóór Akkerman.
    raad = {"voorkeurdrempel": None, "heeft_resultaat": True, "gekozen": {1: [
        {"initialen": "C.", "voornaam": "Cor", "achternaam": "Dijk", "met_voorkeur": True},
        {"initialen": "A.", "achternaam": "Akkerman", "met_voorkeur": True}]}}
    namen = {1: {"kandidaten": {1: {"initialen": "A.", "achternaam": "Akkerman", "woonplaats": "Lindehoeve"},
                                2: {"initialen": "B.", "achternaam": "Beek", "woonplaats": "Lindehoeve"},
                                3: {"initialen": "C.", "voornaam": "Cor", "achternaam": "Dijk", "woonplaats": "Lindehoeve"}}}}
    uit = stel_samen({1}, None, telling, raad, namen, openbaar)
    assert uit["voorkeurdrempel"] == {"procent": 50, "stemmen": 50.0}, "kleine raad: de helft van de kiesdeler"
    assert len(uit["lijsten"]) == 1 and uit["lijsten"][0]["zetels"] == 2
    een, twee, drie = uit["lijsten"][0]["kandidaten"]
    assert een["naam"] == "A. Akkerman" and een["gekozen"] and een["drempel_gehaald"]
    assert twee["naam"] == "B. Beek" and not twee["gekozen"] and not twee["drempel_gehaald"], "nummer 2 in het resultaat is niet plaats 2 op de lijst"
    assert drie["met_voorkeur"] and uit["heeft_gekozenen"]
    # Een gekozene die niet op de lijst terug te vinden is: dan tonen we niemand als gekozen.
    onbekend = {"voorkeurdrempel": None, "heeft_resultaat": True, "gekozen": {1: [{"initialen": "X.", "achternaam": "Vreemd"}]}}
    zonder = stel_samen({1}, None, telling, onbekend, namen, openbaar)
    assert not zonder["heeft_gekozenen"] and not any(k["gekozen"] for k in zonder["lijsten"][0]["kandidaten"])
    # Eén gekozene teruggevonden terwijl de lijst twee zetels heeft: de koppeling is dan niet te vertrouwen.
    half = {"voorkeurdrempel": None, "heeft_resultaat": True, "gekozen": {1: [{"initialen": "A.", "achternaam": "Akkerman"}]}}
    assert not stel_samen({1}, None, telling, half, namen, openbaar)["heeft_gekozenen"]
    # Twee kandidaten met dezelfde initialen en achternaam: de roepnaam beslist.
    tweeling = {1: {"initialen": "J.", "voornaam": "Jan", "achternaam": "Smit"}, 2: {"initialen": "J.", "voornaam": "Jet", "achternaam": "Smit"}}
    assert plaats_gekozenen([{"initialen": "J.", "voornaam": "Jet", "achternaam": "Smit", "met_voorkeur": False}], tweeling) == {2: False}
    assert drie["naam"] == "C. (Cor) Dijk" and drie["gekozen"] and drie["drempel_gehaald"]
    # De lege regel in de telling schuift de stembureaus niet op.
    assert drie["per_bureau"] == [50, 30] and sum(een["per_bureau"]) == een["stemmen"]

    scheef = dict(openbaar, stembureaus=[{"naam": "Dorpshuis", "geldig": 200}, {"naam": "School", "geldig": 300}])
    try:
        stel_samen({1}, None, telling, raad, namen, scheef)
    except ValueError:
        pass
    else:
        raise AssertionError("verwisselde stembureaus moeten worden opgemerkt")
    print("voorkeur: zelftest geslaagd")


if __name__ == "__main__":
    if "--zelftest" in sys.argv:
        zelftest()
    else:
        bouw()
