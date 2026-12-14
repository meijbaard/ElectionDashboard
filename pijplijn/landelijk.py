#!/usr/bin/env python3
"""Telt per verkiezing de stemmen van landelijke partijen over alle gemeenten op.

Uitvoer: data/landelijk.json. Openbaar, want het is een optelsom van openbare
uitslagen. De Jaren-pagina legt de lijn van een gemeente ernaast, en kansen.py
gebruikt het om de beweging in een buurt naast de landelijke te leggen.

Waarom zelf optellen en niet de officiële landelijke uitslag lezen: de
gemeentetellingen staan al in de cache die bouwen.py gebruikt, en alleen zo
herkennen we partijen door de jaren heen op dezelfde manier (Register).
De optelsom wijkt een fractie af van de officiële landelijke uitslag, omdat
de briefstemmen uit het buitenland bij geen gemeente horen. Voor aandelen
en verschuivingen maakt dat niets uit; het staat in de toelichting.

Per verkiezing:
  geldig      geldige stemmen in alle gemeenten samen
  gemeenten   aantal gemeenten met een telling
  partijen    per partij-id:
    stemmen     opgeteld over alle gemeenten
    gemeenten   aantal gemeenten waar de partij op het stembiljet stond
    geldig_waar geldige stemmen in die gemeenten
    aandeel     stemmen / geldig (heel Nederland)
    aandeel_waar stemmen / geldig_waar

Bij een raadsverkiezing doet een landelijke partij niet overal mee. Dan zegt
'aandeel_waar' iets (het aandeel waar je haar kon kiezen) en 'aandeel' weinig.
Lokale partijen staan er niet in: die bestaan maar in één gemeente.

Een volle run leest elke telling van elke gemeente en duurt minuten. Daarom
rekent het script alleen verkiezingen uit die nog niet in het bestand staan;
--opnieuw rekent alles opnieuw, --alleen TK2025,GR2026 alleen die.

Gebruik:
    python3 -B pijplijn/landelijk.py [--opnieuw] [--alleen ID,ID]
    python3 -B pijplijn/landelijk.py --zelftest
"""

import sys

import bron
from gemeen import DATA, lees_json, schrijf_json, verkiezingen
from partijen import Register, kaal

BESTAND = DATA / "landelijk.json"
TOELICHTING = ("Optelsom van de tellingen van alle gemeenten (Kiesraad). Briefstemmen uit het buitenland horen bij "
               "geen gemeente en tellen niet mee; daardoor wijkt het totaal een fractie af van de officiële landelijke "
               "uitslag. Bij raadsverkiezingen doet een landelijke partij niet overal mee: 'aandeel_waar' is haar aandeel "
               "in de gemeenten waar ze op het stembiljet stond.")


def herken(register, naam, gemeentenaam):
    """Partij-id van een landelijke partij of gezamenlijke lijst, of None (lokaal)."""
    gevonden = register.herken(naam)
    if gevonden:
        return gevonden
    # 'CDA Baarn': de plaatsnaam hoort niet bij de partij (zoals in bouwen.py).
    zonder_plaats = " ".join(w for w in (naam or "").split() if kaal(w) != kaal(gemeentenaam))
    if zonder_plaats and zonder_plaats != naam:
        return register.herken(zonder_plaats)
    return None


def tel(verkiezing, register):
    """De optelsom van één verkiezing over alle gemeenten."""
    vid = verkiezing["id"]
    geldig = 0
    gemeenten = 0
    partijen = {}
    for code in bron.gemeentecodes(vid):
        telling = bron.telling(vid, code)
        # Eén telling tegelijk in het geheugen: alle gemeenten samen past er niet goed in.
        bron._tellingen.clear()
        if not telling or not telling.get("totaal"):
            continue
        totaal = telling["totaal"]
        gemeenten += 1
        geldig += totaal["geldig"]
        hier = {}
        for lijst in totaal["lijsten"]:
            pid = herken(register, lijst.get("naam"), telling.get("gemeente_naam", ""))
            if pid and pid in register.partijen:
                hier[pid] = hier.get(pid, 0) + lijst["stemmen"]
        for pid, stemmen in hier.items():
            p = partijen.setdefault(pid, {"stemmen": 0, "gemeenten": 0, "geldig_waar": 0})
            p["stemmen"] += stemmen
            p["gemeenten"] += 1
            p["geldig_waar"] += totaal["geldig"]
    for p in partijen.values():
        p["aandeel"] = round(p["stemmen"] / geldig, 5) if geldig else None
        p["aandeel_waar"] = round(p["stemmen"] / p["geldig_waar"], 5) if p["geldig_waar"] else None
    volgorde = sorted(partijen, key=lambda pid: -partijen[pid]["stemmen"])
    return {"soort": verkiezing["soort"], "datum": verkiezing["datum"], "geldig": geldig, "gemeenten": gemeenten,
            "partijen": {pid: partijen[pid] for pid in volgorde}}


def bijwerken(opnieuw=False, alleen=None, register=None, lijst=None, bestaand=None):
    register = register or Register()
    lijst = lijst if lijst is not None else verkiezingen()
    if bestaand is None:
        bestaand = {} if opnieuw or not BESTAND.exists() else lees_json(BESTAND).get("verkiezingen", {})
    uit = {}
    for verkiezing in lijst:
        vid = verkiezing["id"]
        if alleen and vid not in alleen:
            if vid in bestaand:
                uit[vid] = bestaand[vid]
            continue
        if vid in bestaand and not opnieuw and not alleen:
            uit[vid] = bestaand[vid]
            continue
        try:
            telling = tel(verkiezing, register)
        except FileNotFoundError:
            # Niet in de cache: bouwen.py haalt de bestanden op. Wat er al stond blijft staan.
            print(f"landelijk: {vid} niet in de cache, overgeslagen", file=sys.stderr)
            if vid in bestaand:
                uit[vid] = bestaand[vid]
            continue
        if telling["gemeenten"]:
            uit[vid] = telling
            print(f"landelijk: {vid}: {telling['gemeenten']} gemeenten, {telling['geldig']} geldige stemmen")
    return {"toelichting": TOELICHTING, "verkiezingen": uit}


def zelftest():
    """Twee verzonnen gemeenten, met een plaatsnaam in een lijstnaam en een lokale partij."""
    tellingen = {
        ("TK1", "0001"): {"gemeente_naam": "Voorbeeldstad", "totaal": {"geldig": 1000, "lijsten": [
            {"nr": 1, "naam": "VVD", "stemmen": 600}, {"nr": 2, "naam": "Democraten 66 (D66)", "stemmen": 400}]}},
        ("TK1", "0002"): {"gemeente_naam": "Proefdorp", "totaal": {"geldig": 3000, "lijsten": [
            {"nr": 1, "naam": "VVD", "stemmen": 900}, {"nr": 2, "naam": "D66", "stemmen": 2100}]}},
        ("GR1", "0001"): {"gemeente_naam": "Voorbeeldstad", "totaal": {"geldig": 1000, "lijsten": [
            {"nr": 1, "naam": "VVD Voorbeeldstad", "stemmen": 300}, {"nr": 2, "naam": "Lokaal Belang", "stemmen": 700}]}},
        ("GR1", "0002"): {"gemeente_naam": "Proefdorp", "totaal": {"geldig": 3000, "lijsten": [
            {"nr": 1, "naam": "Dorpspartij", "stemmen": 3000}]}},
    }
    echte = (bron.gemeentecodes, bron.telling)
    bron.gemeentecodes = lambda vid: sorted(c for (v, c) in tellingen if v == vid)
    bron.telling = lambda vid, code: tellingen.get((vid, code))
    try:
        lijst = [{"id": "TK1", "soort": "TK", "datum": "2001-01-01"}, {"id": "GR1", "soort": "GR", "datum": "2002-01-01"}]
        uit = bijwerken(lijst=lijst, bestaand={})["verkiezingen"]
    finally:
        bron.gemeentecodes, bron.telling = echte
    tk = uit["TK1"]
    assert tk["geldig"] == 4000 and tk["gemeenten"] == 2
    assert list(tk["partijen"]) == ["d66", "vvd"], "op volgorde van stemmen"
    assert tk["partijen"]["vvd"] == {"stemmen": 1500, "gemeenten": 2, "geldig_waar": 4000, "aandeel": 0.375, "aandeel_waar": 0.375}
    gr = uit["GR1"]
    # De VVD stond alleen in Voorbeeldstad op het stembiljet: 30% daar, 7,5% van alle stemmen.
    assert gr["partijen"] == {"vvd": {"stemmen": 300, "gemeenten": 1, "geldig_waar": 1000, "aandeel": 0.075, "aandeel_waar": 0.3}}
    assert sum(p["stemmen"] for p in tk["partijen"].values()) <= tk["geldig"]

    # Wat er al stond wordt niet opnieuw geteld, tenzij gevraagd.
    oud = {"TK1": {"bewaard": True}}
    bron.gemeentecodes = lambda vid: (_ for _ in ()).throw(AssertionError("niet opnieuw tellen"))
    try:
        assert bijwerken(lijst=lijst[:1], bestaand=oud)["verkiezingen"] == oud
    finally:
        bron.gemeentecodes, bron.telling = echte
    print("landelijk: zelftest geslaagd")


def main(argv):
    if "--zelftest" in argv:
        zelftest()
        return 0
    alleen = None
    if "--alleen" in argv:
        alleen = set(argv[argv.index("--alleen") + 1].split(","))
    uit = bijwerken(opnieuw="--opnieuw" in argv, alleen=alleen)
    schrijf_json(BESTAND, uit)
    print(f"landelijk: {len(uit['verkiezingen'])} verkiezingen in {BESTAND}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
