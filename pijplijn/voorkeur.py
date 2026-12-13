#!/usr/bin/env python3
"""Voorkeurstemmen: wat elke kandidaat haalde, per stembureau.

Dit zijn officiële cijfers van de Kiesraad en dus openbare data. Per gemeente
en per raadsverkiezing komt er een bestand

    data/gemeenten/<slug>/kandidaten/<verkiezing>.json

met alle lijsten van die verkiezing en per lijst de kandidaten: naam,
woonplaats, stemmen, of ze gekozen zijn, en hun stemmen per stembureau. De
stembureaus staan in dezelfde volgorde als in uitslagen.json, zodat de schil
ze aan buurt en lijststemmen kan koppelen zonder dat hier iets dubbel wordt
opgeslagen.

Dit is een module van bouwen.py: die heeft de tellingen al gelezen, schrijft
het manifest waarin staat voor welke verkiezingen er een bestand is, en is
daarmee de enige die de kandidaatbestanden schrijft. Los draaien bouwt daarom
niets.

    python3 pijplijn/bouwen.py              bouwt alle openbare data, ook dit
    python3 pijplijn/voorkeur.py --zelftest
"""

import sys
import tempfile
from pathlib import Path

import bron
import stembureaus as sb
from gemeen import lees_json, schrijf_json

# Kieswet P 15: een kandidaat is met voorkeurstemmen gekozen met méér stemmen
# dan 25% van de kiesdeler; bij minder dan 19 zetels méér dan de helft. Precies
# op de drempel is niet genoeg; zo rekent ook de uitslagsoftware van de Kiesraad.
DREMPEL_GROTE_RAAD, DREMPEL_KLEINE_RAAD = 25, 50

MAP = "kandidaten"

# De velden van het bestand, in de volgorde waarin ze geschreven worden.
# controleren.py keurt elk bestand met andere velden af.
VELDEN_BESTAND = ["gemeente", "verkiezing", "voorkeurdrempel", "heeft_namen", "heeft_gekozenen", "lijsten"]
VELDEN_LIJST = ["nr", "naam", "partij", "stemmen", "zetels", "kandidaten"]
VELDEN_KANDIDAAT = ["nr", "naam", "woonplaats", "stemmen", "gekozen", "met_voorkeur", "drempel_gehaald", "per_bureau"]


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


def heeft_kandidaatstemmen(telling):
    """Vermeldt de telling bij elke lijst de stemmen per kandidaat?

    Zonder die stemmen valt er niets te tonen; een bestand met lege lijsten
    zou doen alsof er wel cijfers zijn.
    """
    lijsten = telling["totaal"]["lijsten"]
    return bool(lijsten) and all(lijst["kandidaten"] for lijst in lijsten)


def partij_per_lijst(partijen, verkiezing_id):
    """{lijstnummer: partij} voor de partijen die de lijst zelf voerden.

    Een partij die alleen 'via' een gezamenlijke lijst of via haar onderdelen
    meedeed is niet de eigenaar van die lijst: anders zou één lijst onder
    meerdere partijen te boek staan.
    """
    eigenaar = {}
    for partij in partijen:
        ingang = partij.get("lijsten", {}).get(verkiezing_id)
        if ingang and not ingang.get("via"):
            for nr in ingang["nrs"]:
                eigenaar[nr] = partij["id"]
    return eigenaar


def drempel_bij(zetels):
    """De voorkeurdrempel in procenten van de kiesdeler bij een raad van zoveel zetels (Kieswet P 15)."""
    if not zetels:
        return None
    return DREMPEL_GROTE_RAAD if zetels >= 19 else DREMPEL_KLEINE_RAAD


def stel_samen(telling, raad, namen, openbaar, eigenaar):
    """Alle lijsten van één raadsverkiezing met hun kandidaten.

    openbaar is de uitslag zoals die in uitslagen.json komt; eigenaar komt uit
    partij_per_lijst.
    """
    bureaus = lijn_bureaus_uit(telling, openbaar)
    blok = openbaar.get("zetels") or {}
    # Het zetelaantal beslist, niet de verkiezingsdefinitie: die noemt soms de
    # drempel van het andere stelsel (Heemstede 2022: 21 zetels, definitie 50).
    # Alleen zonder bekend zetelaantal valt er op de definitie terug te vallen.
    procent = drempel_bij(blok.get("aantal")) or raad.get("voorkeurdrempel")
    drempel = blok["kiesdeler"] * procent / 100 if blok.get("kiesdeler") and procent else None
    openbare_lijsten = {l["nr"]: l for l in openbaar["lijsten"]}

    # Eerst voor alle lijsten de gekozenen terugzoeken. Het bestand heeft één
    # aanduiding 'heeft_gekozenen': lukt het bij één lijst niet sluitend, dan
    # tonen we bij geen enkele lijst wie gekozen is.
    gekozenen_bekend = bool(raad.get("heeft_resultaat")) and bool(namen)
    gekozen_per_lijst = {}
    for lijst in telling["totaal"]["lijsten"]:
        if not gekozenen_bekend:
            break
        bekend = namen.get(lijst["nr"], {}).get("kandidaten", {})
        gekozen = plaats_gekozenen(raad.get("gekozen", {}).get(lijst["nr"], []), bekend)
        zetels = openbare_lijsten[lijst["nr"]].get("zetels")
        # Sluit het aantal teruggevonden gekozenen niet aan op de zetels van de lijst, dan klopt de koppeling niet.
        if gekozen is None or (zetels is not None and len(gekozen) != zetels):
            gekozenen_bekend = False
        gekozen_per_lijst[lijst["nr"]] = gekozen
    if not gekozenen_bekend:
        gekozen_per_lijst = {}

    lijsten = []
    for lijst in telling["totaal"]["lijsten"]:
        per_bureau = {}
        for kolom, bureau in enumerate(bureaus):
            for regel in bureau["lijsten"]:
                if regel["nr"] == lijst["nr"]:
                    for kandidaat in regel["kandidaten"]:
                        per_bureau.setdefault(kandidaat["nr"], [0] * len(bureaus))[kolom] = kandidaat["stemmen"]
        bekend = (namen or {}).get(lijst["nr"], {}).get("kandidaten", {})
        gekozen = gekozen_per_lijst.get(lijst["nr"], {})
        openbare_lijst = openbare_lijsten[lijst["nr"]]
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
                "drempel_gehaald": drempel is not None and kandidaat["stemmen"] > drempel,
                "per_bureau": per_bureau.get(kandidaat["nr"], [0] * len(bureaus)),
            })
        lijsten.append({
            "nr": lijst["nr"],
            "naam": openbare_lijst["naam"],
            "partij": eigenaar.get(lijst["nr"]),
            "stemmen": lijst["stemmen"],
            "zetels": openbare_lijst.get("zetels"),
            "kandidaten": kandidaten,
        })
    return {
        "voorkeurdrempel": {"procent": procent, "stemmen": round(drempel, 1) if drempel is not None else None},
        "heeft_namen": bool(namen),
        "heeft_gekozenen": gekozenen_bekend,
        "lijsten": lijsten,
    }


def bestanden_van_gemeente(gemeente, tellingen, partijen, uitslagen, raad_van=bron.raad, namen_van=bron.kandidatenlijst):
    """De kandidaatbestanden van één gemeente: {verkiezing: inhoud}.

    tellingen: [(verkiezing, telling)] zoals bouwen.py ze heeft gelezen. Alleen
    raadsverkiezingen, en alleen als de telling stemmen per kandidaat bevat.
    raad_van en namen_van zijn er om de zelftest zonder bronbestanden te
    laten draaien.
    """
    bestanden = {}
    for verkiezing, telling in tellingen:
        if verkiezing["soort"] != "GR" or not heeft_kandidaatstemmen(telling):
            continue
        try:
            inhoud = stel_samen(telling, raad_van(verkiezing["id"], telling), namen_van(verkiezing["id"], telling),
                                uitslagen[verkiezing["id"]], partij_per_lijst(partijen, verkiezing["id"]))
        except ValueError as fout:
            raise SystemExit(f"{gemeente['naam']} {verkiezing['id']}: de voorkeurstemmen zijn niet aan de "
                             f"stembureaus van de openbare uitslag te koppelen ({fout}).")
        bestanden[verkiezing["id"]] = {"gemeente": gemeente["code"], "verkiezing": verkiezing["id"], **inhoud}
    return bestanden


def markeer(overzicht, bestanden):
    """Zet in het verkiezingsoverzicht van het manifest bij welke verkiezingen een kandidaatbestand hoort."""
    for regel in overzicht:
        if regel["id"] in bestanden:
            regel["kandidaten"] = True
        else:
            regel.pop("kandidaten", None)


def schrijf(map_gemeente, bestanden):
    """Schrijft de kandidaatbestanden en ruimt op wat er niet meer hoort.

    Een bestand van een verkiezing waarvan de telling niet meer in de cache
    staat zou anders blijven liggen, terwijl het manifest het niet meer noemt.
    """
    map_ = Path(map_gemeente) / MAP
    for verkiezing_id, inhoud in bestanden.items():
        schrijf_json(map_ / f"{verkiezing_id}.json", inhoud, compact=True)
    if map_.is_dir():
        for pad in sorted(map_.iterdir()):
            if pad.is_file() and pad.stem not in bestanden:
                pad.unlink()
        if not any(map_.iterdir()):
            map_.rmdir()


# --- zelftest: verzonnen lijst ---------------------------------------------

def zelftest():
    assert volledige_naam({"initialen": "J.A.", "voornaam": "Jan", "tussenvoegsel": "de", "achternaam": "Vries"}) == "J.A. (Jan) de Vries"
    assert volledige_naam({"initialen": "M.", "achternaam": "Bakker"}) == "M. Bakker"
    assert volledige_naam({}) == "Onbekend"

    def bureau(naam, geldig, a, b):
        return {"naam_ruw": naam, "geldig": geldig, "blanco": 0, "ongeldig": 0, "lijsten": [
            {"nr": 1, "stemmen": sum(a), "kandidaten": [{"nr": i + 1, "stemmen": s} for i, s in enumerate(a)]},
            {"nr": 2, "stemmen": sum(b), "kandidaten": [{"nr": i + 1, "stemmen": s} for i, s in enumerate(b)]}]}

    # Voorbeeldstad: vijf zetels, 500 geldige stemmen, kiesdeler 100. Lijst Roos haalt er drie, Dorpsbelang twee.
    telling = {
        "totaal": {"lijsten": [
            {"nr": 1, "naam": "Lijst Roos", "stemmen": 300, "kandidaten": [
                {"nr": 1, "stemmen": 150}, {"nr": 2, "stemmen": 10}, {"nr": 3, "stemmen": 80}, {"nr": 4, "stemmen": 60}]},
            {"nr": 2, "naam": "Dorpsbelang", "stemmen": 200, "kandidaten": [{"nr": 1, "stemmen": 120}, {"nr": 2, "stemmen": 80}]}]},
        "stembureaus": [
            bureau("Dorpshuis", 300, [80, 5, 50, 45], [70, 50]),
            {"naam_ruw": "RESERVELIJST", "geldig": 0, "blanco": 0, "ongeldig": 0, "lijsten": []},
            bureau("School", 200, [70, 5, 30, 15], [50, 30]),
        ],
    }
    openbaar = {
        "zetels": {"aantal": 5, "kiesdeler": 100.0},
        "lijsten": [{"nr": 1, "naam": "Lijst Roos", "zetels": 3}, {"nr": 2, "naam": "Dorpsbelang", "zetels": 2}],
        "stembureaus": [{"naam": "Dorpshuis", "geldig": 300}, {"naam": "School", "geldig": 200}],
    }
    eigenaar = {1: "lijst-roos", 2: "dorpsbelang"}
    dorpsbelang_gekozen = [{"initialen": "D.", "achternaam": "Eik", "met_voorkeur": True},
                           {"initialen": "E.", "achternaam": "Gaal", "met_voorkeur": True}]
    # Het resultaat noemt de gekozenen op naam, in de volgorde van verkiezing: Dijk (plaats 3) staat er als tweede.
    raad = {"voorkeurdrempel": None, "heeft_resultaat": True, "gekozen": {
        1: [{"initialen": "A.", "achternaam": "Akkerman", "met_voorkeur": True},
            {"initialen": "C.", "voornaam": "Cor", "achternaam": "Dijk", "met_voorkeur": True},
            {"initialen": "F.", "achternaam": "Haan", "met_voorkeur": True}],
        2: dorpsbelang_gekozen}}
    namen = {1: {"kandidaten": {1: {"initialen": "A.", "achternaam": "Akkerman", "woonplaats": "Voorbeeldstad"},
                                2: {"initialen": "B.", "achternaam": "Beek", "woonplaats": "Voorbeeldstad"},
                                3: {"initialen": "C.", "voornaam": "Cor", "achternaam": "Dijk", "woonplaats": "Proefdorp"},
                                4: {"initialen": "F.", "achternaam": "Haan", "woonplaats": "Voorbeeldstad"}}},
             2: {"kandidaten": {1: {"initialen": "D.", "achternaam": "Eik", "woonplaats": "Proefdorp"},
                                2: {"initialen": "E.", "achternaam": "Gaal", "woonplaats": "Proefdorp"}}}}
    uit = stel_samen(telling, raad, namen, openbaar, eigenaar)
    assert uit["voorkeurdrempel"] == {"procent": 50, "stemmen": 50.0}, "kleine raad: de helft van de kiesdeler"
    # De definitie noemt soms de drempel van het andere stelsel; het zetelaantal beslist.
    groot = dict(openbaar, zetels={"aantal": 21, "kiesdeler": 100.0})
    assert stel_samen(telling, dict(raad, voorkeurdrempel=50), namen, groot, eigenaar)["voorkeurdrempel"] == \
        {"procent": 25, "stemmen": 25.0}, "grote raad: een kwart, wat de definitie ook zegt"
    onbekend = dict(openbaar, zetels={"kiesdeler": 100.0})
    assert stel_samen(telling, dict(raad, voorkeurdrempel=25), namen, onbekend, eigenaar)["voorkeurdrempel"]["procent"] == 25, \
        "zonder zetelaantal telt de definitie"
    assert (drempel_bij(18), drempel_bij(19), drempel_bij(None)) == (50, 25, None)
    # Precies op de drempel is niet genoeg: bij kiesdeler 160 ligt die op 80, en twee kandidaten hebben er 80.
    grens = stel_samen(telling, raad, namen, dict(openbaar, zetels={"aantal": 5, "kiesdeler": 160.0}), eigenaar)
    assert grens["voorkeurdrempel"] == {"procent": 50, "stemmen": 80.0}
    assert [[k["drempel_gehaald"] for k in l["kandidaten"]] for l in grens["lijsten"]] == \
        [[True, False, False, False], [True, False]], "80 stemmen bij een drempel van 80 haalt het niet"
    # Alle lijsten van de verkiezing, in lijstvolgorde, elk met de partij die de lijst voerde.
    assert [(l["nr"], l["partij"], l["stemmen"], l["zetels"]) for l in uit["lijsten"]] == \
        [(1, "lijst-roos", 300, 3), (2, "dorpsbelang", 200, 2)]
    assert list(uit["lijsten"][0]) == VELDEN_LIJST and list(uit["lijsten"][0]["kandidaten"][0]) == VELDEN_KANDIDAAT
    een, twee, drie, vier = uit["lijsten"][0]["kandidaten"]
    assert een["naam"] == "A. Akkerman" and een["gekozen"] and een["drempel_gehaald"]
    assert twee["naam"] == "B. Beek" and not twee["gekozen"] and not twee["drempel_gehaald"], "nummer 2 in het resultaat is niet plaats 2 op de lijst"
    assert drie["naam"] == "C. (Cor) Dijk" and drie["gekozen"] and drie["met_voorkeur"] and drie["drempel_gehaald"]
    assert drie["woonplaats"] == "Proefdorp" and vier["gekozen"] and uit["heeft_gekozenen"]
    assert all(k["gekozen"] for k in uit["lijsten"][1]["kandidaten"])
    # De lege regel in de telling schuift de stembureaus niet op.
    assert drie["per_bureau"] == [50, 30] and sum(een["per_bureau"]) == een["stemmen"]
    assert uit["lijsten"][1]["kandidaten"][0]["per_bureau"] == [70, 50]
    # Een lijst zonder partij in het manifest krijgt null, geen verzonnen kenmerk.
    assert stel_samen(telling, raad, namen, openbaar, {1: "lijst-roos"})["lijsten"][1]["partij"] is None

    def niemand_gekozen(resultaat):
        return not resultaat["heeft_gekozenen"] and not any(k["gekozen"] or k["met_voorkeur"]
                                                            for l in resultaat["lijsten"] for k in l["kandidaten"])

    # Een gekozene die niet op de lijst terug te vinden is: dan tonen we niemand als gekozen,
    # ook niet op de andere lijst waar het wel sluitend lukte.
    onbekend = dict(raad, gekozen={1: [{"initialen": "X.", "achternaam": "Vreemd"}], 2: dorpsbelang_gekozen})
    assert niemand_gekozen(stel_samen(telling, onbekend, namen, openbaar, eigenaar))
    onbekend_op_twee = dict(raad, gekozen={1: raad["gekozen"][1], 2: [{"initialen": "X.", "achternaam": "Vreemd"}]})
    assert niemand_gekozen(stel_samen(telling, onbekend_op_twee, namen, openbaar, eigenaar)), \
        "een mislukte koppeling op een latere lijst haalt ook de eerdere lijsten terug"
    # Eén gekozene teruggevonden terwijl de lijst drie zetels heeft: de koppeling is dan niet te vertrouwen.
    half = dict(raad, gekozen={1: [{"initialen": "A.", "achternaam": "Akkerman"}], 2: dorpsbelang_gekozen})
    assert niemand_gekozen(stel_samen(telling, half, namen, openbaar, eigenaar))
    # Geen kandidatenlijst met namen: wel stemmen, geen namen en geen gekozenen.
    naamloos = stel_samen(telling, raad, None, openbaar, eigenaar)
    assert not naamloos["heeft_namen"] and niemand_gekozen(naamloos)
    assert naamloos["lijsten"][0]["kandidaten"][2]["naam"] == "Kandidaat 3" and naamloos["lijsten"][0]["kandidaten"][2]["woonplaats"] is None
    # Twee kandidaten met dezelfde initialen en achternaam: de roepnaam beslist.
    tweeling = {1: {"initialen": "J.", "voornaam": "Jan", "achternaam": "Smit"}, 2: {"initialen": "J.", "voornaam": "Jet", "achternaam": "Smit"}}
    assert plaats_gekozenen([{"initialen": "J.", "voornaam": "Jet", "achternaam": "Smit", "met_voorkeur": False}], tweeling) == {2: False}

    scheef = dict(openbaar, stembureaus=[{"naam": "Dorpshuis", "geldig": 200}, {"naam": "School", "geldig": 300}])
    try:
        stel_samen(telling, raad, namen, scheef, eigenaar)
    except ValueError:
        pass
    else:
        raise AssertionError("verwisselde stembureaus moeten worden opgemerkt")

    # De eigenaar van een lijst: wie 'via' een andere lijst meedeed is dat niet.
    partijen = [
        {"id": "lijst-roos", "lijsten": {"GR2022": {"nrs": [1]}}},
        {"id": "dorpsbelang", "lijsten": {"GR2022": {"nrs": [2]}, "GR2018": {"nrs": [1]}}},
        {"id": "roos-en-dorp", "lijsten": {"GR2022": {"nrs": [1, 2], "via": "onderdelen"}}},
    ]
    assert partij_per_lijst(partijen, "GR2022") == eigenaar
    assert partij_per_lijst(partijen, "GR2018") == {1: "dorpsbelang"}

    # Per gemeente: alleen raadsverkiezingen, en alleen met stemmen per kandidaat.
    gemeente = {"code": "GM9001", "naam": "Voorbeeldstad"}
    gr22 = {"id": "GR2022", "soort": "GR"}
    gr18 = {"id": "GR2018", "soort": "GR"}
    tk21 = {"id": "TK2021", "soort": "TK"}
    zonder_kandidaten = {"totaal": {"lijsten": [{"nr": 1, "naam": "Dorpsbelang", "stemmen": 10, "kandidaten": []}]}, "stembureaus": []}
    tellingen = [(gr18, zonder_kandidaten), (tk21, telling), (gr22, telling)]
    uitslagen = {"GR2022": openbaar, "TK2021": openbaar}
    bestanden = bestanden_van_gemeente(gemeente, tellingen, partijen, uitslagen,
                                       raad_van=lambda v, t: raad, namen_van=lambda v, t: namen)
    assert list(bestanden) == ["GR2022"]
    assert list(bestanden["GR2022"]) == VELDEN_BESTAND
    assert bestanden["GR2022"]["gemeente"] == "GM9001" and bestanden["GR2022"]["verkiezing"] == "GR2022"
    try:
        bestanden_van_gemeente(gemeente, [(gr22, telling)], partijen, {"GR2022": scheef},
                               raad_van=lambda v, t: raad, namen_van=lambda v, t: namen)
    except SystemExit as fout:
        assert "Voorbeeldstad GR2022" in str(fout)
    else:
        raise AssertionError("een telling die niet op de openbare uitslag past moet de bouw stoppen")

    overzicht = [{"id": "GR2018", "soort": "GR", "kandidaten": True}, {"id": "TK2021", "soort": "TK"}, {"id": "GR2022", "soort": "GR"}]
    markeer(overzicht, bestanden)
    assert overzicht == [{"id": "GR2018", "soort": "GR"}, {"id": "TK2021", "soort": "TK"}, {"id": "GR2022", "soort": "GR", "kandidaten": True}]

    # Schrijven ruimt een bestand op van een verkiezing die er niet meer bij hoort.
    with tempfile.TemporaryDirectory() as tijdelijk:
        map_ = Path(tijdelijk) / "voorbeeldstad"
        schrijf_json(map_ / MAP / "GR2018.json", {"oud": True})
        schrijf(map_, bestanden)
        assert sorted(p.name for p in (map_ / MAP).iterdir()) == ["GR2022.json"]
        assert lees_json(map_ / MAP / "GR2022.json") == bestanden["GR2022"]
        schrijf(map_, {})
        assert not (map_ / MAP).exists(), "zonder bestanden blijft er geen lege map achter"
    print("voorkeur: zelftest geslaagd")


if __name__ == "__main__":
    if "--zelftest" in sys.argv:
        zelftest()
    else:
        # Wie dit nog los aanroept (een oud draaiboek) krijgt uitleg in plaats van een fout:
        # er valt hier niets meer afzonderlijk te schrijven.
        print("voorkeur: de voorkeurstemmen zijn openbare data en worden gebouwd door pijplijn/bouwen.py "
              "(data/gemeenten/<gemeente>/kandidaten/). Er is niets geschreven.")
