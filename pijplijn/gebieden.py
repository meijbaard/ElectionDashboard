#!/usr/bin/env python3
"""Buurt- en wijkgrenzen per gemeente, uit de CBS Wijk- en buurtkaart bij PDOK.

De buurt is de eenheid van het dashboard: kleine gemeenten hebben maar één
wijk (Woudenberg), dus alleen op buurtniveau valt er iets te vergelijken.

De grenzen dienen twee doelen:
  - de kaart in de schil (data/gemeenten/<slug>/gebieden.geojson, vereenvoudigd);
  - bepalen in welke buurt een stembureau staat (punt-in-vlak, op de
    onvereenvoudigde grens).

Gebruik:
    python3 pijplijn/gebieden.py              # alle gemeenten uit config/gemeenten.json
    python3 pijplijn/gebieden.py --vers       # opnieuw ophalen bij PDOK
    python3 pijplijn/gebieden.py --zelftest
"""

import re
import sys
import urllib.parse

from gemeen import CACHE, CONFIG, DATA, gemeenten, haal_json, lees_json, schrijf_json

WFS = "https://service.pdok.nl/cbs/wijkenbuurten/{jaar}/wfs/v1_0"
# Ruim onder de breedte van een straat (ongeveer 5 meter), zodat buurten
# zichtbaar op elkaar blijven aansluiten.
TOLERANTIE = 0.00005
DECIMALEN = 5


def _wfs_url(jaar, laag, gemeentecode):
    filter_ = ("<Filter><PropertyIsEqualTo><PropertyName>gemeentecode</PropertyName>"
               f"<Literal>{gemeentecode}</Literal></PropertyIsEqualTo></Filter>")
    vraag = {
        "request": "GetFeature", "service": "WFS", "version": "2.0.0",
        "typeNames": f"wijkenbuurten:{laag}", "outputFormat": "application/json",
        "srsName": "EPSG:4326", "filter": filter_,
    }
    return WFS.format(jaar=jaar) + "?" + urllib.parse.urlencode(vraag)


def haal_laag(jaar, laag, gemeentecode, vers=False):
    """Haalt buurten of wijken van één gemeente op; bewaart het antwoord in de cache."""
    pad = CACHE / "gebieden" / str(jaar) / f"{gemeentecode}-{laag}.json"
    if pad.exists() and not vers:
        return lees_json(pad)
    antwoord = haal_json(_wfs_url(jaar, laag, gemeentecode))
    if not antwoord.get("features"):
        raise SystemExit(f"PDOK geeft geen {laag} voor {gemeentecode} in {jaar}")
    schrijf_json(pad, antwoord, compact=True)
    return antwoord


# --- meetkunde, zonder bibliotheken ---------------------------------------

def _afstand_tot_lijn(p, a, b):
    (px, py), (ax, ay), (bx, by) = p, a, b
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return ((px - ax) ** 2 + (py - ay) ** 2) ** 0.5
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return ((px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2) ** 0.5


def vereenvoudig_lijn(punten, tolerantie=TOLERANTIE):
    """Douglas-Peucker, zonder recursie zodat een lange grens de stapel niet opblaast."""
    if len(punten) < 3:
        return list(punten)
    houden = [False] * len(punten)
    houden[0] = houden[-1] = True
    stapel = [(0, len(punten) - 1)]
    while stapel:
        begin, eind = stapel.pop()
        verste, grootste = None, tolerantie
        for i in range(begin + 1, eind):
            afstand = _afstand_tot_lijn(punten[i], punten[begin], punten[eind])
            if afstand > grootste:
                verste, grootste = i, afstand
        if verste is not None:
            houden[verste] = True
            stapel.append((begin, verste))
            stapel.append((verste, eind))
    return [p for p, h in zip(punten, houden) if h]


def _ring(ring):
    """Vereenvoudigt een gesloten ring; een ring die tot een streep inklapt vervalt."""
    # Een gesloten ring heeft begin = eind; Douglas-Peucker heeft twee
    # verschillende ankers nodig, dus knippen we op het verste punt.
    if len(ring) < 5:
        kort = ring
    else:
        verste = max(range(len(ring)), key=lambda i: (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2)
        kort = vereenvoudig_lijn(ring[:verste + 1])[:-1] + vereenvoudig_lijn(ring[verste:])
    afgerond = []
    for x, y in kort:
        punt = [round(x, DECIMALEN), round(y, DECIMALEN)]
        if not afgerond or afgerond[-1] != punt:
            afgerond.append(punt)
    if afgerond and afgerond[0] != afgerond[-1]:
        afgerond.append(afgerond[0])
    return afgerond if len(afgerond) >= 4 else None


def veelvlakken(geometrie):
    """Geeft de vlakken van een Polygon of MultiPolygon als lijst van ringenlijsten."""
    if geometrie["type"] == "Polygon":
        return [geometrie["coordinates"]]
    if geometrie["type"] == "MultiPolygon":
        return geometrie["coordinates"]
    raise ValueError(f"onverwachte geometrie: {geometrie['type']}")


def vereenvoudig(geometrie):
    vlakken = []
    for vlak in veelvlakken(geometrie):
        ringen = [_ring([(p[0], p[1]) for p in ring]) for ring in vlak]
        if ringen and ringen[0]:
            vlakken.append([r for r in ringen if r])
    return {"type": "MultiPolygon", "coordinates": vlakken}


def _in_ring(punt, ring):
    x, y = punt
    binnen = False
    for i in range(len(ring) - 1):
        (x1, y1), (x2, y2) = ring[i][:2], ring[i + 1][:2]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            binnen = not binnen
    return binnen


def punt_in_vlak(punt, geometrie):
    """Ligt [lengte, breedte] in de geometrie? Gaten tellen als buiten."""
    for vlak in veelvlakken(geometrie):
        if _in_ring(punt, vlak[0]) and not any(_in_ring(punt, gat) for gat in vlak[1:]):
            return True
    return False


def middelpunt(geometrie):
    """Zwaartepunt van het grootste vlak, voor een label of een afstand."""
    beste, grootste = None, -1.0
    for vlak in veelvlakken(geometrie):
        ring = vlak[0]
        oppervlak = sx = sy = 0.0
        for i in range(len(ring) - 1):
            (x1, y1), (x2, y2) = ring[i][:2], ring[i + 1][:2]
            kruis = x1 * y2 - x2 * y1
            oppervlak += kruis
            sx += (x1 + x2) * kruis
            sy += (y1 + y2) * kruis
        if abs(oppervlak) > grootste and oppervlak != 0:
            grootste = abs(oppervlak)
            beste = [round(sx / (3 * oppervlak), DECIMALEN), round(sy / (3 * oppervlak), DECIMALEN)]
    return beste


def afstand_meter(a, b):
    """Afstand tussen twee punten [lengte, breedte]; op gemeenteschaal volstaat een plat vlak."""
    import math
    breedte = math.radians((a[1] + b[1]) / 2)
    dx = (a[0] - b[0]) * 111320 * math.cos(breedte)
    dy = (a[1] - b[1]) * 110540
    return (dx * dx + dy * dy) ** 0.5


# --- per gemeente ----------------------------------------------------------

_WIJKNUMMER = re.compile(r"^Wijk \d+\s+")


def schone_wijknaam(naam):
    """'Wijk 01 Baarn-Noord' → 'Baarn-Noord'; het nummer zegt de lezer niets."""
    return _WIJKNUMMER.sub("", naam or "").strip() or naam


def laad(gemeente, jaar=None, vers=False):
    """Geeft de buurten en wijken van een gemeente met hun volledige geometrie.

    {'buurten': [{'code', 'naam', 'wijk', 'geometrie', 'midden'}], 'wijken': [...]}
    Water-vlakken (CBS: water = 'JA') doen niet mee: daar woont en stemt niemand.
    """
    jaar = jaar or lees_json(CONFIG / "gemeenten.json")["gebiedsjaar"]
    uitkomst = {"jaar": jaar, "buurten": [], "wijken": []}
    for laag, sleutel in (("buurten", "buurt"), ("wijken", "wijk")):
        for feature in haal_laag(jaar, laag, gemeente["code"], vers)["features"]:
            eigenschappen = feature["properties"]
            if eigenschappen.get("water") == "JA":
                continue
            gebied = {
                "code": eigenschappen[sleutel + "code"],
                "naam": eigenschappen[sleutel + "naam"],
                "geometrie": feature["geometry"],
                "midden": middelpunt(feature["geometry"]),
            }
            if laag == "buurten":
                gebied["wijk"] = eigenschappen["wijkcode"]
            else:
                gebied["naam"] = schone_wijknaam(gebied["naam"])
            uitkomst[laag].append(gebied)
        uitkomst[laag].sort(key=lambda g: g["code"])
    return uitkomst


def buurt_van(punt, gebieden):
    """De buurt waarin een punt ligt, of None als het buiten de gemeente valt."""
    for buurt in gebieden["buurten"]:
        if punt_in_vlak(punt, buurt["geometrie"]):
            return buurt
    return None


def bouw(gemeente, vers=False):
    """Schrijft gebieden.geojson voor de kaart en geeft de gebieden terug."""
    gebieden = laad(gemeente, vers=vers)
    features = []
    for soort, lijst in (("buurt", gebieden["buurten"]), ("wijk", gebieden["wijken"])):
        for gebied in lijst:
            eigenschappen = {"code": gebied["code"], "naam": gebied["naam"], "soort": soort}
            if soort == "buurt":
                eigenschappen["wijk"] = gebied["wijk"]
            features.append({"type": "Feature", "properties": eigenschappen,
                             "geometry": vereenvoudig(gebied["geometrie"])})
    schrijf_json(DATA / "gemeenten" / gemeente["slug"] / "gebieden.geojson", {
        "type": "FeatureCollection",
        "bron": f"CBS Wijk- en buurtkaart {gebieden['jaar']} via PDOK",
        "features": features,
    }, compact=True)
    return gebieden


def zelftest():
    vierkant = {"type": "Polygon", "coordinates": [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]],
                                                   [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]]]}
    assert punt_in_vlak([3, 3], vierkant)
    assert not punt_in_vlak([1.5, 1.5], vierkant), "een gat telt als buiten"
    assert not punt_in_vlak([5, 5], vierkant)
    assert middelpunt({"type": "Polygon", "coordinates": [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]]}) == [2.0, 2.0]

    # Een punt dat nauwelijks van de rechte lijn afwijkt verdwijnt, een hoek blijft.
    lijn = [(0, 0), (1, 0.00001), (2, 0), (2, 2)]
    assert vereenvoudig_lijn(lijn) == [(0, 0), (2, 0), (2, 2)]
    ring = [(5.0, 52.0), (5.001, 52.0000001), (5.002, 52.0), (5.002, 52.002), (5.0, 52.002), (5.0, 52.0)]
    uit = vereenvoudig({"type": "Polygon", "coordinates": [ring]})
    assert uit["type"] == "MultiPolygon"
    buiten = uit["coordinates"][0][0]
    assert buiten[0] == buiten[-1] and len(buiten) == 5, buiten
    assert schone_wijknaam("Wijk 01 Baarn-Noord, Eemdal en Eemland") == "Baarn-Noord, Eemdal en Eemland"
    assert schone_wijknaam("Centrum") == "Centrum"
    assert 600 < afstand_meter([5.0, 52.0], [5.01, 52.0]) < 700
    print("gebieden: zelftest geslaagd")


if __name__ == "__main__":
    if "--zelftest" in sys.argv:
        zelftest()
    else:
        for gemeente in gemeenten():
            gebieden = bouw(gemeente, vers="--vers" in sys.argv)
            print(f"{gemeente['naam']}: {len(gebieden['buurten'])} buurten, {len(gebieden['wijken'])} wijken")
