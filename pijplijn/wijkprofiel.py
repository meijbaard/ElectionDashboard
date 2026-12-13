#!/usr/bin/env python3
"""CBS-kerncijfers per buurt, wijk en gemeente: het wijkprofiel naast de uitslag.

Bron: CBS Kerncijfers wijken en buurten, één tabel per jaar. Die tabellen
lopen niet gelijk op: de nieuwste heeft al inwonertallen maar nog geen
inkomens of opleidingsniveaus, die een à twee jaar later volgen. Per
indicator nemen we daarom de nieuwste tabel waarin de buurten van de
gemeente een waarde hebben, en melden bij elk cijfer het jaar.

Een cijfer uit een ouder jaar is alleen bruikbaar als de buurt sindsdien
dezelfde is gebleven. Het CBS zegt dat per buurt in de kolom
'IndelingswijzigingGemeenteWijkBuurt' (1 = ongewijzigd); is een buurt
gewijzigd, dan blijft het oudere cijfer weg in plaats van bij de verkeerde
grens te belanden.

Gebruik:
    python3 pijplijn/wijkprofiel.py            # alle gemeenten uit config/gemeenten.json
    python3 pijplijn/wijkprofiel.py --vers     # opnieuw ophalen bij het CBS
    python3 pijplijn/wijkprofiel.py --zelftest
"""

import re
import sys
import urllib.parse

from gemeen import CACHE, CONFIG, DATA, gemeenten, haal_json, lees_json, schrijf_json

ODATA = "https://opendata.cbs.nl/ODataApi/odata/{tabel}/TypedDataSet"
_VOLGNUMMER = re.compile(r"_\d+$")
ONGEWIJZIGD = "1"


def haal_tabel(tabel, gemeentecode, vers=False):
    """Alle rijen (gemeente, wijken, buurten) van één gemeente uit één CBS-tabel.

    Geeft {code: {kolom-zonder-volgnummer: waarde}}.
    """
    pad = CACHE / "cbs" / tabel / f"{gemeentecode}.json"
    if pad.exists() and not vers:
        ruw = lees_json(pad)
    else:
        cijfers = gemeentecode[2:]
        filter_ = (f"startswith(WijkenEnBuurten,'BU{cijfers}') or startswith(WijkenEnBuurten,'WK{cijfers}') "
                   f"or startswith(WijkenEnBuurten,'GM{cijfers}')")
        url = ODATA.format(tabel=tabel) + "?" + urllib.parse.urlencode({"$format": "json", "$filter": filter_})
        ruw = haal_json(url)["value"]
        schrijf_json(pad, ruw, compact=True)
    return {rij["WijkenEnBuurten"].strip(): _schoon(rij) for rij in ruw}


def _schoon(rij):
    schoon = {}
    for kolom, waarde in rij.items():
        if isinstance(waarde, str):
            waarde = waarde.strip() or None
        schoon[_VOLGNUMMER.sub("", kolom)] = waarde
    return schoon


def _getal(waarde):
    if isinstance(waarde, bool) or waarde is None:
        return None
    if isinstance(waarde, (int, float)):
        return waarde
    try:
        return float(str(waarde).replace(",", "."))
    except ValueError:
        return None


def waarde_van(indicator, rij):
    """Rekent één indicator uit voor één rij; None als een onderdeel ontbreekt."""
    teller = None
    for kolom in [indicator["kolom"], *indicator.get("ook", [])]:
        teller = _getal(rij.get(kolom))
        if teller is not None:
            break
    if teller is None:
        return None
    if not indicator.get("noemer"):
        return teller
    delen = [_getal(rij.get(kolom)) for kolom in indicator["noemer"]]
    if any(d is None for d in delen) or sum(delen) <= 0:
        return None
    factor = indicator.get("factor", 100)
    return round(teller / sum(delen) * factor, 1)


def stel_samen(config, tabellen, codes, gebiedsjaar):
    """Kiest per indicator het jaar en rekent de waarden uit.

    tabellen: {jaar: {code: rij}}; codes: de gebieden van de kaart (gebiedsjaar).
    """
    jaren = sorted(tabellen, reverse=True)
    buurten = [c for c in codes if c.startswith("BU")]

    def bruikbaar(code, jaar):
        """Is het gebied sinds `jaar` ongewijzigd gebleven tot en met het gebiedsjaar?"""
        for later in jaren:
            if jaar < later <= gebiedsjaar:
                rij = tabellen[later].get(code)
                if rij is None or str(rij.get("IndelingswijzigingGemeenteWijkBuurt") or "").strip() != ONGEWIJZIGD:
                    return False
        return jaar <= gebiedsjaar

    indicatoren, gebieden = [], {code: {} for code in codes}
    for indicator in config["indicatoren"]:
        per_jaar = {}
        for jaar in jaren:
            waarden = {}
            for code in codes:
                rij = tabellen[jaar].get(code)
                if rij is not None and bruikbaar(code, jaar):
                    waarde = waarde_van(indicator, rij)
                    if waarde is not None:
                        waarden[code] = waarde
            per_jaar[jaar] = waarden
        gevuld = {jaar: sum(1 for c in buurten if c in per_jaar[jaar]) for jaar in jaren}
        meeste = max(gevuld.values(), default=0)
        # Het nieuwste jaar dat de buurten goeddeels vult; een tabel waarin
        # pas een paar buurten een cijfer hebben is nog niet af.
        gekozen = next((jaar for jaar in jaren if meeste and gevuld[jaar] * 2 >= meeste), None)
        if gekozen is None:
            gekozen = next((jaar for jaar in jaren if per_jaar[jaar]), None)
        if gekozen is None:
            continue
        beschrijving = {k: indicator[k] for k in ("id", "groep", "naam", "eenheid", "toelichting") if k in indicator}
        beschrijving["jaar"] = gekozen
        indicatoren.append(beschrijving)
        for code, waarde in per_jaar[gekozen].items():
            gebieden[code][indicator["id"]] = int(waarde) if float(waarde).is_integer() else waarde
    return indicatoren, gebieden


def bouw(gemeente, codes, vers=False):
    """Schrijft wijkprofiel.json voor één gemeente. `codes`: buurt- en wijkcodes van de kaart."""
    config = lees_json(CONFIG / "wijkprofiel.json")
    gebiedsjaar = lees_json(CONFIG / "gemeenten.json")["gebiedsjaar"]
    tabellen = {t["jaar"]: haal_tabel(t["id"], gemeente["code"], vers) for t in config["tabellen"]}
    alle_codes = [gemeente["code"], *codes]
    indicatoren, gebieden = stel_samen(config, tabellen, alle_codes, gebiedsjaar)
    uitvoer = {
        "gemeente": gemeente["code"],
        "gebiedsjaar": gebiedsjaar,
        "bron": {
            "naam": "CBS, Kerncijfers wijken en buurten",
            "tabellen": [{"id": t["id"], "jaar": t["jaar"],
                          "url": f"https://opendata.cbs.nl/statline/#/CBS/nl/dataset/{t['id']}/table"}
                         for t in config["tabellen"]],
            "licentie": "CC BY 4.0",
        },
        "groepen": config["groepen"],
        "indicatoren": indicatoren,
        "gebieden": gebieden,
    }
    schrijf_json(DATA / "gemeenten" / gemeente["slug"] / "wijkprofiel.json", uitvoer)
    return uitvoer


def zelftest():
    config = {"indicatoren": [
        {"id": "inwoners", "kolom": "AantalInwoners", "naam": "Inwoners", "groep": "b", "eenheid": "aantal"},
        {"id": "oud", "kolom": "k_65JaarOfOuder", "noemer": ["AantalInwoners"], "naam": "65+", "groep": "b", "eenheid": "%"},
        {"id": "inkomen", "kolom": "GemiddeldInkomenPerInwoner", "naam": "Inkomen", "groep": "w", "eenheid": "x"},
        {"id": "autos", "kolom": "NieuweNaam", "ook": ["OudeNaam"], "naam": "Auto's", "groep": "o", "eenheid": "x"},
        {"id": "nergens", "kolom": "BestaatNiet", "naam": "Leeg", "groep": "o", "eenheid": "x"},
    ]}
    assert _schoon({"AantalInwoners_5": 100, "Gemeentenaam_1": "Lindehoeve   ", "Leeg_9": "   "}) == \
        {"AantalInwoners": 100, "Gemeentenaam": "Lindehoeve", "Leeg": None}
    assert waarde_van(config["indicatoren"][1], {"k_65JaarOfOuder": 25, "AantalInwoners": 200}) == 12.5
    assert waarde_van(config["indicatoren"][1], {"k_65JaarOfOuder": 25, "AantalInwoners": 0}) is None
    assert waarde_van(config["indicatoren"][3], {"OudeNaam": 1.2}) == 1.2

    wijziging = "IndelingswijzigingGemeenteWijkBuurt"
    tabellen = {
        2025: {"GM9999": {"AantalInwoners": 300, wijziging: "1"},
               "BU1": {"AantalInwoners": 200, "k_65JaarOfOuder": 50, wijziging: "1"},
               "BU2": {"AantalInwoners": 100, "k_65JaarOfOuder": 10, wijziging: "3"}},
        2024: {"GM9999": {"AantalInwoners": 290, "GemiddeldInkomenPerInwoner": 30.5, wijziging: "1"},
               "BU1": {"AantalInwoners": 190, "GemiddeldInkomenPerInwoner": 31.0, "OudeNaam": 1.1, wijziging: "1"},
               "BU2": {"AantalInwoners": 100, "GemiddeldInkomenPerInwoner": 29.0, wijziging: "1"}},
    }
    indicatoren, gebieden = stel_samen(config, tabellen, ["GM9999", "BU1", "BU2"], 2025)
    jaren = {i["id"]: i["jaar"] for i in indicatoren}
    assert jaren == {"inwoners": 2025, "oud": 2025, "inkomen": 2024, "autos": 2024}, jaren
    assert gebieden["BU1"] == {"inwoners": 200, "oud": 25, "inkomen": 31, "autos": 1.1}, gebieden["BU1"]
    # BU2 is in 2025 van grens veranderd: het inkomen van 2024 hoort bij de oude grens.
    assert gebieden["BU2"] == {"inwoners": 100, "oud": 10}, gebieden["BU2"]
    assert gebieden["GM9999"]["inkomen"] == 30.5
    print("wijkprofiel: zelftest geslaagd")


if __name__ == "__main__":
    if "--zelftest" in sys.argv:
        zelftest()
    else:
        import gebieden as gebiedenmodule
        for gemeente in gemeenten():
            kaart = gebiedenmodule.laad(gemeente)
            codes = [g["code"] for g in kaart["wijken"]] + [g["code"] for g in kaart["buurten"]]
            profiel = bouw(gemeente, codes, vers="--vers" in sys.argv)
            print(f"{gemeente['naam']}: {len(profiel['indicatoren'])} indicatoren, "
                  + ", ".join(f"{i['id']}={i['jaar']}" for i in profiel["indicatoren"] if i["jaar"] != profiel["gebiedsjaar"]))
