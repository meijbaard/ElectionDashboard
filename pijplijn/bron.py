#!/usr/bin/env python3
"""Zoekt bij een gemeente en een verkiezing de bijbehorende Kiesraad-bestanden.

Eén plek waar de eigenaardigheden van de bronbestanden zijn opgevangen, zodat
bouwen, controleren en de partij-analyses dezelfde gegevens zien:

  - De telling van een gemeente vinden we op gemeentecode, niet op bestandsnaam.
  - Bij een raadsverkiezing horen de definitie (110a), de kandidatenlijsten
    (230b) en het resultaat (520) bij dezelfde verkiezingscode ('GR2026_Baarn').
  - Bij Kamer-, Staten- en Europese verkiezingen zijn er kandidatenlijsten per
    kieskring. De telling noemt de kieskring niet altijd ('geen', 'alle');
    dan kiezen we de lijst die past bij het aantal kandidaten per lijst in
    de telling.
  - Het aantal raadszetels halen we uit het resultaat (het aantal gekozenen):
    de verkiezingsdefinitie is daarin niet altijd juist (Heemstede 2022
    vermeldt 1 zetel).
"""

import eml

_index = {}
_tellingen = {}


def _per_verkiezing(verkiezing_id):
    if verkiezing_id not in _index:
        op_gemeente, op_code = {}, {}
        for ingang in eml.indexeer(verkiezing_id):
            if ingang["eml"] == "510b":
                op_gemeente.setdefault(ingang["gezag"], []).append(ingang)
            else:
                op_code.setdefault((ingang["eml"], ingang["verkiezing"]), []).append(ingang)
        _index[verkiezing_id] = (op_gemeente, op_code)
    return _index[verkiezing_id]


def gemeentecodes(verkiezing_id):
    """De viercijferige codes van alle gemeenten met een telling in deze verkiezing."""
    return sorted(code for code in _per_verkiezing(verkiezing_id)[0] if code and code.isdigit())


def telling(verkiezing_id, gemeentecode):
    """De telling van één gemeente ('GM0308' of '0308'), of None als die er niet is."""
    code = gemeentecode[-4:]
    sleutel = (verkiezing_id, code)
    if sleutel not in _tellingen:
        ingangen = _per_verkiezing(verkiezing_id)[0].get(code, [])
        if not ingangen:
            _tellingen[sleutel] = None
        else:
            # Een enkele keer staat een gemeente er dubbel in (herziene
            # telling); de laatste in het archief is de definitieve.
            _tellingen[sleutel] = eml.lees_telling(eml.open_bestand(verkiezing_id, ingangen[-1]))
    return _tellingen[sleutel]


def totaaltellingen(verkiezing_id):
    """De landelijke totaaltellingen (EML 510d), één per verkiezingscode: bij de
    Staten één per provincie, anders één. Leeg als het archief er geen heeft."""
    per_code = {}
    for (soort, code), ingangen in _per_verkiezing(verkiezing_id)[1].items():
        if soort == "510d" and ingangen:
            # Net als bij een gemeente: de laatste in het archief is de definitieve.
            per_code[code] = ingangen[-1]
    return [eml.lees_telling(eml.open_bestand(verkiezing_id, per_code[code])) for code in sorted(per_code)]


def _bij(verkiezing_id, soort, verkiezingscode):
    return _per_verkiezing(verkiezing_id)[1].get((soort, verkiezingscode), [])


def kandidatenlijst(verkiezing_id, telling_):
    """De kandidatenlijsten die bij deze telling horen: {lijstnr: {'naam', 'kandidaten', 'combinatie'}}."""
    ingangen = _bij(verkiezing_id, "230b", telling_["verkiezing"])
    if not ingangen:
        return None
    if len(ingangen) > 1:
        op_kieskring = [i for i in ingangen if i["kieskring"] == telling_.get("kieskring")]
        if len(op_kieskring) == 1:
            ingangen = op_kieskring
    if len(ingangen) == 1:
        return eml.lees_kandidatenlijst(eml.open_bestand(verkiezing_id, ingangen[0]))
    # Meerdere kieskringen en de telling zegt niet welke: neem de lijst waarvan
    # het aantal kandidaten per lijst het best bij de telling past.
    geteld = {lijst["nr"]: len(lijst["kandidaten"]) for lijst in telling_["totaal"]["lijsten"]}
    beste, beste_score = None, -1
    for ingang in ingangen:
        lijsten = eml.lees_kandidatenlijst(eml.open_bestand(verkiezing_id, ingang))
        score = sum(1 for nr, aantal in geteld.items() if nr in lijsten and len(lijsten[nr]["kandidaten"]) == aantal)
        if score > beste_score:
            beste, beste_score = lijsten, score
    return beste if beste_score == len(geteld) else None


def raad(verkiezing_id, telling_):
    """Zetels en gekozenen van een raadsverkiezing, voor zover de bestanden er zijn.

    {'zetels': n, 'gekozen': {lijstnr: [gekozenen, op naam]}, 'combinaties': [[lijstnrs]],
     'kandidaten': {lijstnr: aantal}, 'aantekeningen': [...]}
    """
    aantekeningen = []
    gekozen = {}
    for ingang in _bij(verkiezing_id, "520", telling_["verkiezing"])[-1:]:
        resultaat = eml.lees_resultaat(eml.open_bestand(verkiezing_id, ingang))
        gekozen = {nr: lijst["gekozen"] for nr, lijst in resultaat.items()}
    definitie = {}
    for ingang in _bij(verkiezing_id, "110a", telling_["verkiezing"])[-1:]:
        definitie = eml.lees_definitie(eml.open_bestand(verkiezing_id, ingang))
    aantal_gekozen = sum(len(g) for g in gekozen.values())
    zetels = aantal_gekozen or definitie.get("zetels")
    if aantal_gekozen and definitie.get("zetels") and definitie["zetels"] != aantal_gekozen:
        aantekeningen.append({
            "soort": "bronfout",
            "tekst": f"De verkiezingsdefinitie van de Kiesraad vermeldt {definitie['zetels']} zetels; "
                     f"er zijn {aantal_gekozen} raadsleden gekozen. Het dashboard rekent met {aantal_gekozen}.",
        })
    lijsten = kandidatenlijst(verkiezing_id, telling_) or {}
    groepen = {}
    for nr, lijst in lijsten.items():
        if lijst.get("combinatie"):
            groepen.setdefault(lijst["combinatie"], []).append(nr)
    return {
        "zetels": zetels,
        "voorkeurdrempel": definitie.get("voorkeurdrempel"),
        "gekozen": gekozen,
        "heeft_resultaat": bool(aantal_gekozen),
        "combinaties": [sorted(nrs) for nrs in groepen.values() if len(nrs) > 1],
        "kandidaten": {lijst["nr"]: len(lijst["kandidaten"]) for lijst in telling_["totaal"]["lijsten"]},
        "aantekeningen": aantekeningen,
    }
