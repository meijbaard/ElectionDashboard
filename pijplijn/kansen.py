#!/usr/bin/env python3
"""Kansenkaart: waar valt er voor een partij iets te halen, per buurt.

Leest de openbare uitvoer van de pijplijn (data/) en schrijft per partij die
aan de laatste raadsverkiezing meedeed een bestand

    afgeschermd/gemeenten/<slug>/<partij>/kansen.json

Dat bestand is voor ingelogde partijen en komt nooit in git: de cijfers zijn
openbaar, het kant-en-klare instrument niet.

De kansenkaart is een hulpmiddel, geen voorspelling. Ze bestaat uit losse
onderdelen die elk uit te leggen zijn en elk in stemmen worden uitgedrukt.
Alle onderdelen meten hetzelfde soort ding: hoeveel stemmen de partij erbij
had als de buurt het net zo goed deed als de partij gemiddeld in de gemeente
doet. Zo zijn ze onderling te vergelijken en beloven ze niet meer dan de
partij elders al waarmaakt.

  achterstand    de buurt blijft achter bij het eigen gemiddelde
  gat            de partij zet haar landelijke aanhang hier slechter om in
                 raadsstemmen dan elders (alleen landelijke partijen)
  mobilisatie    de buurt blijft bij de raadsverkiezing vaker thuis dan de
                 rest van de gemeente, en de partij heeft er aanhang
  trend          winst of verlies sinds de vorige raadsverkiezing, naast die
                 van de gemeente
  beweeglijkheid hoeveel van de stemmen in de buurt van partij wisselde

Een buurt is hier een buurt met een eigen gewoon stembureau, samen met de
buurten zonder stembureau die er vermoedelijk stemmen ('bedient').

    python3 pijplijn/kansen.py            schrijft alle bestanden
    python3 pijplijn/kansen.py --zelftest
"""

import sys

from gemeen import AFGESCHERMD, DATA, gemeenten, lees_json, schrijf_json
import zetels as zetelmodule

# Vanaf dit veelvoud van het eigen gemiddelde heet een buurt sterk.
STERK_VANAF = 1.15
# Onder deze aantallen geldige stemmen zegt een buurtuitslag weinig.
WEINIG_STEMMEN = 300
MATIG_STEMMEN = 800

TYPERINGEN = {
    "winnen": "De partij haalt hier minder dan haar gemiddelde of haar landelijke aanhang doet verwachten. Hier is bij de huidige opkomst het meeste in te halen.",
    "mobiliseren": "Deze buurt blijft bij de raadsverkiezing vaker thuis dan de rest van de gemeente, terwijl de partij er aanhang heeft.",
    "vasthouden": "Een sterke buurt: de partij haalt hier duidelijk meer dan gemiddeld en er is weinig in te halen.",
    "lage prioriteit": "Weinig in te halen en geen sterke buurt: extra inzet levert hier naar verwachting het minst op.",
}


def buurtcijfers(uitslag, telt_mee):
    """De uitslag per buurt met een eigen gewoon stembureau: {buurt: {geldig, stemmen, bureaus}}."""
    cijfers = {}
    for bureau in uitslag["stembureaus"]:
        if not bureau.get("buurt") or bureau["soort"] not in telt_mee:
            continue
        cijfer = cijfers.setdefault(bureau["buurt"], {"geldig": 0, "stemmen": [0] * len(uitslag["lijsten"]), "bureaus": []})
        cijfer["geldig"] += bureau["geldig"]
        cijfer["stemmen"] = [a + b for a, b in zip(cijfer["stemmen"], bureau["stemmen"])]
        cijfer["bureaus"].append(bureau["naam"])
    return cijfers


def stemmen_van(partij, verkiezing_id, uitslag, telling=None):
    """De stemmen van een partij in een telling (rij op lijstvolgorde), ook onder een andere vlag; None als ze niet meedeed."""
    ingang = partij["lijsten"].get(verkiezing_id)
    if not ingang:
        return None
    rij = telling if telling is not None else [lijst["stemmen"] for lijst in uitslag["lijsten"]]
    return sum(rij[kolom] for kolom, lijst in enumerate(uitslag["lijsten"]) if lijst["nr"] in ingang["nrs"])


def _som(cijfers):
    """Alle buurten samen: de gemeente, maar dan alleen de gewone stembureaus."""
    if not cijfers:
        return None
    breedte = len(next(iter(cijfers.values()))["stemmen"])
    return {
        "geldig": sum(c["geldig"] for c in cijfers.values()),
        "stemmen": [sum(c["stemmen"][i] for c in cijfers.values()) for i in range(breedte)],
    }


def _aandeel(partij, verkiezing_id, uitslag, cijfer):
    if not cijfer or not cijfer["geldig"]:
        return None
    stemmen = stemmen_van(partij, verkiezing_id, uitslag, cijfer["stemmen"])
    return None if stemmen is None else stemmen / cijfer["geldig"]


def beweeglijkheid(partijen, nu_id, nu, cijfer_nu, vorige_id, vorige, cijfer_vorige):
    """Welk deel van de stemmen van partij wisselde tussen twee verkiezingen (Pedersen-index).

    Per lijst van nu het verschil met wat dezelfde partij de vorige keer
    haalde; wat toen naar inmiddels verdwenen lijsten ging telt als verschoven.
    """
    if not cijfer_nu or not cijfer_vorige or not cijfer_nu["geldig"] or not cijfer_vorige["geldig"]:
        return None
    verschil, gedekt = 0.0, 0.0
    for kolom, lijst in enumerate(nu["lijsten"]):
        aandeel_nu = cijfer_nu["stemmen"][kolom] / cijfer_nu["geldig"]
        toen = stemmen_van(partijen[lijst["partij"]], vorige_id, vorige, cijfer_vorige["stemmen"])
        aandeel_toen = (toen or 0) / cijfer_vorige["geldig"]
        verschil += abs(aandeel_nu - aandeel_toen)
        gedekt += aandeel_toen
    # Twee lijsten van nu kunnen dezelfde gezamenlijke lijst van toen als
    # voorganger hebben; dan is er meer dan alles gedekt en valt er niets bij.
    verschil += max(0.0, 1.0 - gedekt)
    return min(1.0, verschil / 2)


def _rond(waarde, cijfers=4):
    return None if waarde is None else round(waarde, cijfers)


def _punten(waarde):
    return None if waarde is None else round(waarde * 100, 1)


def kies_verkiezingen(manifest, partij):
    """Welke verkiezingen de kansenkaart naast elkaar legt, of None als de partij niet aan de laatste raadsverkiezing meedeed."""
    raad = [v for v in manifest["verkiezingen"] if v["soort"] == "GR"]
    if not raad:
        return None
    nu = raad[-1]
    eigen = partij["lijsten"].get(nu["id"])
    # Wie alleen als onderdeel van een gezamenlijke lijst meedeed heeft geen eigen kaart: die hoort bij de lijst.
    if not eigen or eigen.get("via"):
        return None
    vorige = next((v for v in reversed(raad[:-1]) if v["id"] in partij["lijsten"]), None)
    landelijk = []
    if partij.get("soort") == "landelijk":
        for soort in ("TK", "PS", "EP"):
            laatste = next((v for v in reversed(manifest["verkiezingen"])
                            if v["soort"] == soort and v["id"] in partij["lijsten"]), None)
            if laatste:
                landelijk.append(laatste)
    kamer = next((v for v in reversed(manifest["verkiezingen"]) if v["soort"] == "TK"), None)
    return {"nu": nu, "vorige": vorige, "landelijk": landelijk, "kamer": kamer}


def bereken(manifest, uitslagen, partij):
    """De kansenkaart van één partij, of None als ze niet aan de laatste raadsverkiezing meedeed."""
    keuze = kies_verkiezingen(manifest, partij)
    if not keuze:
        return None
    telt_mee = set(manifest["telt_mee_in_buurt"])
    partijen = {p["id"]: p for p in manifest["partijen"]}
    naam_van = {b["code"]: b["naam"] for b in manifest["buurten"]}
    nu_id = keuze["nu"]["id"]
    nu = uitslagen[nu_id]
    cijfers_nu = buurtcijfers(nu, telt_mee)
    if not cijfers_nu:
        return None
    per_verkiezing = {v["id"]: buurtcijfers(uitslagen[v["id"]], telt_mee)
                      for v in [keuze["vorige"], keuze["kamer"], *keuze["landelijk"]] if v}

    # De gemeente als maatstaf: alleen de gewone stembureaus, zodat buurt en
    # gemeente op dezelfde manier geteld zijn.
    gemeente_nu = _som(cijfers_nu)
    maatstaf = _aandeel(partij, nu_id, nu, gemeente_nu)

    def gemeente_aandeel(verkiezing):
        return _aandeel(partij, verkiezing["id"], uitslagen[verkiezing["id"]], _som(per_verkiezing[verkiezing["id"]]))

    landelijk_gemeente = [a for a in (gemeente_aandeel(v) for v in keuze["landelijk"]) if a is not None]
    landelijk_gemeente = sum(landelijk_gemeente) / len(landelijk_gemeente) if landelijk_gemeente else None
    # Hoe goed de partij haar landelijke aanhang in de gemeente omzet in raadsstemmen.
    omzetting_gemeente = maatstaf / landelijk_gemeente if landelijk_gemeente else None
    trend_gemeente = None
    if keuze["vorige"]:
        toen = gemeente_aandeel(keuze["vorige"])
        trend_gemeente = None if toen is None else maatstaf - toen
    uitval_gemeente = None
    if keuze["kamer"]:
        kamer_gemeente = _som(per_verkiezing[keuze["kamer"]["id"]])
        if kamer_gemeente and kamer_gemeente["geldig"]:
            uitval_gemeente = 1 - gemeente_nu["geldig"] / kamer_gemeente["geldig"]
    beweeglijk_gemeente = None
    if keuze["vorige"]:
        beweeglijk_gemeente = beweeglijkheid(partijen, nu_id, nu, gemeente_nu, keuze["vorige"]["id"],
                                             uitslagen[keuze["vorige"]["id"]], _som(per_verkiezing[keuze["vorige"]["id"]]))

    totaal_partij = stemmen_van(partij, nu_id, nu)
    # Wat telt als 'iets te halen': een procent van de eigen stemmen, en nooit minder dan tien.
    drempel = max(10, round(0.01 * totaal_partij))
    bedient = {}
    for buurt, anker in (nu.get("buurt_stemt_in") or {}).items():
        bedient.setdefault(anker, []).append(buurt)

    buurten = []
    for code, cijfer in cijfers_nu.items():
        geldig = cijfer["geldig"]
        stemmen = stemmen_van(partij, nu_id, nu, cijfer["stemmen"])
        aandeel = stemmen / geldig if geldig else 0.0
        kanttekeningen = []

        achterstand = {"punten": _punten(aandeel - maatstaf), "stemmen": max(0, round((maatstaf - aandeel) * geldig))}

        gat = None
        if keuze["landelijk"]:
            reeks = []
            for verkiezing in keuze["landelijk"]:
                waarde = _aandeel(partij, verkiezing["id"], uitslagen[verkiezing["id"]], per_verkiezing[verkiezing["id"]].get(code))
                if waarde is not None:
                    reeks.append(waarde)
            if reeks and omzetting_gemeente is not None:
                landelijk = sum(reeks) / len(reeks)
                verwacht = landelijk * omzetting_gemeente
                gat = {
                    "landelijk": _rond(landelijk),
                    "verwacht": _rond(verwacht),
                    "punten": _punten(aandeel - verwacht),
                    "stemmen": max(0, round((verwacht - aandeel) * geldig)),
                    # Wie landelijk wel en lokaal niet op de partij stemt, omgerekend naar de opkomst van de raadsverkiezing.
                    "pool": max(0, round((landelijk - aandeel) * geldig)),
                    "verkiezingen": len(reeks),
                }

        mobilisatie = None
        if keuze["kamer"] and uitval_gemeente is not None:
            kamer_id = keuze["kamer"]["id"]
            kamer = per_verkiezing[kamer_id].get(code)
            if kamer and kamer["geldig"]:
                if len(kamer["bureaus"]) != len(cijfer["bureaus"]):
                    kanttekeningen.append(
                        f"Bij {keuze['kamer']['naam']} stonden er {len(kamer['bureaus'])} stembureaus in deze buurt, "
                        f"bij {keuze['nu']['naam']} {len(cijfer['bureaus'])}: de opkomst is daardoor niet te vergelijken.")
                else:
                    uitval = 1 - geldig / kamer["geldig"]
                    # De aanhang onder thuisblijvers schatten we op wat de partij hier bij de
                    # Kamerverkiezing haalde; een lokale partij deed daar niet mee, dan de raad.
                    aanhang = _aandeel(partij, kamer_id, uitslagen[kamer_id], kamer) if partij.get("soort") == "landelijk" else None
                    if aanhang is None:
                        aanhang = aandeel
                    extra_thuis = max(0.0, (uitval - uitval_gemeente) * kamer["geldig"])
                    mobilisatie = {
                        "uitval": _rond(uitval),
                        "thuisblijvers": max(0, kamer["geldig"] - geldig),
                        "aanhang": _rond(aanhang),
                        "stemmen": round(extra_thuis * aanhang),
                        "pool": round(max(0, kamer["geldig"] - geldig) * aanhang),
                    }

        trend = None
        beweeglijk = None
        if keuze["vorige"]:
            vorige_id = keuze["vorige"]["id"]
            toen_cijfer = per_verkiezing[vorige_id].get(code)
            toen = _aandeel(partij, vorige_id, uitslagen[vorige_id], toen_cijfer)
            if toen is not None:
                trend = {"punten": _punten(aandeel - toen),
                         "relatief": _punten(aandeel - toen - trend_gemeente) if trend_gemeente is not None else None}
                beweeglijk = _rond(beweeglijkheid(partijen, nu_id, nu, cijfer, vorige_id, uitslagen[vorige_id], toen_cijfer))
                if len(toen_cijfer["bureaus"]) != len(cijfer["bureaus"]):
                    kanttekeningen.append(
                        f"Het aantal stembureaus in deze buurt veranderde sinds {keuze['vorige']['naam']}; "
                        "een verschuiving kan daar ook door komen.")
            else:
                kanttekeningen.append(f"Bij {keuze['vorige']['naam']} stond hier geen stembureau: geen trend.")

        winbaar = max(achterstand["stemmen"], gat["stemmen"] if gat else 0)
        mobiliseerbaar = mobilisatie["stemmen"] if mobilisatie else 0
        sterk = aandeel >= maatstaf * STERK_VANAF
        # In een sterke buurt gaat vasthouden voor, tenzij er echt veel te halen valt.
        nodig = 2 * drempel if sterk else drempel
        if winbaar < nodig and mobiliseerbaar < nodig:
            typering = "vasthouden" if sterk else "lage prioriteit"
        elif mobiliseerbaar > winbaar:
            typering = "mobiliseren"
        else:
            typering = "winnen"

        if geldig < WEINIG_STEMMEN:
            zekerheid = "laag"
            kanttekeningen.append(f"Maar {geldig} geldige stemmen: een handvol kiezers verschuift het beeld.")
        elif geldig < MATIG_STEMMEN or kanttekeningen:
            zekerheid = "beperkt"
        else:
            zekerheid = "redelijk"

        buurten.append({
            "code": code,
            "naam": naam_van.get(code, code),
            "bedient": sorted(bedient.get(code, [])),
            "stembureaus": cijfer["bureaus"],
            "geldig": geldig,
            "stemmen": stemmen,
            "aandeel": _rond(aandeel),
            "onderdelen": {
                "achterstand": achterstand,
                "gat": gat,
                "mobilisatie": mobilisatie,
                "trend": trend,
                "beweeglijkheid": beweeglijk,
            },
            "winbaar": winbaar,
            "mobiliseerbaar": mobiliseerbaar,
            "potentieel": winbaar + mobiliseerbaar,
            "typering": typering,
            "zekerheid": zekerheid,
            "kanttekeningen": kanttekeningen,
        })
    buurten.sort(key=lambda b: (-b["potentieel"], b["code"]))

    # Afgezet tegen wat een zetel kost: dezelfde rekenkern als de zetelpagina.
    zetels = None
    blok = nu.get("zetels")
    if blok:
        lijststemmen = [lijst["stemmen"] for lijst in nu["lijsten"]]
        kolom = next(i for i, lijst in enumerate(nu["lijsten"]) if lijst["nr"] in partij["lijsten"][nu_id]["nrs"])
        marge = zetelmodule.marges(lijststemmen, blok["aantal"], blok["stelsel"])[kolom]
        zetels = {
            "aantal": nu["lijsten"][kolom].get("zetels"),
            "raad": blok["aantal"],
            "tot_volgende_zetel": marge["tot_volgende_zetel"],
            "marge_laatste_zetel": marge["marge_laatste_zetel"],
        }

    return {
        "gemeente": manifest["code"],
        "partij": {"id": partij["id"], "naam": partij["naam"], "soort": partij.get("soort")},
        "verkiezingen": {
            "nu": nu_id,
            "vorige": keuze["vorige"]["id"] if keuze["vorige"] else None,
            "landelijk": [v["id"] for v in keuze["landelijk"]],
            "kamer": keuze["kamer"]["id"] if keuze["kamer"] else None,
        },
        "gemeentecijfers": {
            "stemmen": totaal_partij,
            "aandeel": _rond(totaal_partij / nu["geldig"]) if nu["geldig"] else None,
            # De maatstaf voor de buurten: het aandeel in de gewone stembureaus samen.
            "maatstaf": _rond(maatstaf),
            "landelijk": _rond(landelijk_gemeente),
            "omzetting": _rond(omzetting_gemeente, 3),
            "trend": _punten(trend_gemeente),
            "uitval": _rond(uitval_gemeente),
            "beweeglijkheid": _rond(beweeglijk_gemeente),
            "zetels": zetels,
        },
        "regels": {"sterk_vanaf": STERK_VANAF, "drempel_stemmen": drempel,
                   "weinig_stemmen": WEINIG_STEMMEN, "matig_stemmen": MATIG_STEMMEN},
        "typeringen": TYPERINGEN,
        "totaal": {
            "winbaar": sum(b["winbaar"] for b in buurten),
            "mobiliseerbaar": sum(b["mobiliseerbaar"] for b in buurten),
            "potentieel": sum(b["potentieel"] for b in buurten),
        },
        "buurten": buurten,
    }


def bouw():
    geschreven = 0
    for gemeente in gemeenten():
        map_ = DATA / "gemeenten" / gemeente["slug"]
        manifest = lees_json(map_ / "manifest.json")
        uitslagen = lees_json(map_ / "uitslagen.json")["verkiezingen"]
        aantal = 0
        for partij in manifest["partijen"]:
            kaart = bereken(manifest, uitslagen, partij)
            if kaart is None:
                continue
            schrijf_json(AFGESCHERMD / "gemeenten" / gemeente["slug"] / partij["id"] / "kansen.json", kaart)
            aantal += 1
        print(f"{gemeente['naam']}: kansenkaart voor {aantal} partijen")
        geschreven += aantal
    return geschreven


# --- zelftest: verzonnen gemeente ------------------------------------------

def _proefgemeente():
    """Drie buurten, twee raadsverkiezingen en een Kamerverkiezing. Alles verzonnen."""
    def bureau(nr, buurt, geldig, stemmen, soort="vast"):
        return {"id": f"sb{nr:02d}", "naam": f"Bureau {nr}", "soort": soort, "buurt": buurt, "geldig": geldig, "stemmen": stemmen}

    manifest = {
        "code": "GM9999", "telt_mee_in_buurt": ["vast"],
        "buurten": [{"code": "A", "naam": "Akkerwijk"}, {"code": "B", "naam": "Beekdal"},
                    {"code": "C", "naam": "Centrum"}, {"code": "D", "naam": "Dijkzicht"}],
        "verkiezingen": [
            {"id": "GR1", "soort": "GR", "naam": "Raad 1"}, {"id": "TK1", "soort": "TK", "naam": "Kamer 1"},
            {"id": "GR2", "soort": "GR", "naam": "Raad 2"},
        ],
        "partijen": [
            {"id": "roos", "naam": "Roos", "soort": "landelijk", "lijsten": {"GR1": {"nrs": [1]}, "TK1": {"nrs": [1]}, "GR2": {"nrs": [1]}}},
            {"id": "dorp", "naam": "Dorpsbelang", "soort": "lokaal", "lijsten": {"GR1": {"nrs": [2]}, "GR2": {"nrs": [2]}}},
            {"id": "eik", "naam": "Eik", "soort": "landelijk", "lijsten": {"TK1": {"nrs": [2]}}},
        ],
    }
    uitslagen = {
        "GR1": {"geldig": 3000, "lijsten": [{"nr": 1, "partij": "roos", "stemmen": 1200}, {"nr": 2, "partij": "dorp", "stemmen": 1800}],
                "stembureaus": [bureau(1, "A", 1000, [400, 600]), bureau(2, "B", 1000, [400, 600]), bureau(3, "C", 1000, [400, 600])]},
        "TK1": {"geldig": 4500, "lijsten": [{"nr": 1, "partij": "roos", "stemmen": 2700}, {"nr": 2, "partij": "eik", "stemmen": 1800}],
                "stembureaus": [bureau(1, "A", 1200, [720, 480]), bureau(2, "B", 1800, [1080, 720]), bureau(3, "C", 1200, [720, 480]),
                                bureau(4, "C", 300, [180, 120], soort="station")]},
        "GR2": {"geldig": 3200, "buurt_stemt_in": {"D": "A"},
                "zetels": {"aantal": 15, "stelsel": "overschotten"},
                "lijsten": [{"nr": 1, "partij": "roos", "stemmen": 1300, "zetels": 6}, {"nr": 2, "partij": "dorp", "stemmen": 1900, "zetels": 9}],
                "stembureaus": [bureau(1, "A", 1000, [500, 500]), bureau(2, "B", 1000, [300, 700]), bureau(3, "C", 1000, [400, 600]),
                                bureau(4, "C", 200, [100, 100], soort="station")]},
    }
    return manifest, uitslagen


def zelftest():
    manifest, uitslagen = _proefgemeente()
    partijen = {p["id"]: p for p in manifest["partijen"]}

    kaart = bereken(manifest, uitslagen, partijen["roos"])
    assert kaart["verkiezingen"] == {"nu": "GR2", "vorige": "GR1", "landelijk": ["TK1"], "kamer": "TK1"}
    # Het station telt mee in het gemeentetotaal, niet in de maatstaf voor buurten.
    assert kaart["gemeentecijfers"]["stemmen"] == 1300
    assert kaart["gemeentecijfers"]["maatstaf"] == 0.4
    per = {b["code"]: b for b in kaart["buurten"]}
    assert set(per) == {"A", "B", "C"}, "een buurt zonder stembureau krijgt geen eigen regel"
    assert per["A"]["bedient"] == ["D"]
    # Beekdal haalt 30% tegen 40% gemiddeld: 100 stemmen achterstand op 1000.
    assert per["B"]["onderdelen"]["achterstand"] == {"punten": -10.0, "stemmen": 100}
    assert per["A"]["onderdelen"]["achterstand"]["stemmen"] == 0
    # Landelijk 60% in elke buurt, in de gemeente omgezet in 40% bij de raad (factor 2/3).
    assert per["B"]["onderdelen"]["gat"]["verwacht"] == 0.4 and per["B"]["onderdelen"]["gat"]["stemmen"] == 100
    assert per["B"]["onderdelen"]["gat"]["pool"] == 300
    # Beekdal: 1800 stemmen bij de Kamer, 1000 bij de raad; de gemeente verloor 1200 van 4200.
    mob = per["B"]["onderdelen"]["mobilisatie"]
    assert mob["thuisblijvers"] == 800 and mob["aanhang"] == 0.6
    assert mob["stemmen"] == round((800 / 1800 - 1200 / 4200) * 1800 * 0.6)
    assert per["A"]["onderdelen"]["mobilisatie"]["stemmen"] == 0, "wie minder thuisblijft dan gemiddeld heeft niets in te halen"
    assert per["B"]["onderdelen"]["trend"]["punten"] == -10.0
    assert per["A"]["onderdelen"]["beweeglijkheid"] == 0.1
    assert per["B"]["typering"] == "mobiliseren" and per["A"]["typering"] == "vasthouden"
    assert kaart["buurten"][0]["code"] == "B", "de buurt met het meeste potentieel staat bovenaan"
    assert kaart["totaal"]["potentieel"] == sum(b["potentieel"] for b in kaart["buurten"])
    assert kaart["gemeentecijfers"]["zetels"]["aantal"] == 6 and kaart["gemeentecijfers"]["zetels"]["tot_volgende_zetel"] > 0

    lokaal = bereken(manifest, uitslagen, partijen["dorp"])
    assert all(b["onderdelen"]["gat"] is None for b in lokaal["buurten"]), "een lokale partij heeft geen landelijke aanhang"
    # Zonder Kamerlijst schatten we de aanhang onder thuisblijvers op de raadsuitslag.
    assert {b["code"]: b for b in lokaal["buurten"]}["B"]["onderdelen"]["mobilisatie"]["aanhang"] == 0.7

    assert bereken(manifest, uitslagen, partijen["eik"]) is None, "wie niet aan de raadsverkiezing meedeed krijgt geen kaart"
    print("kansen: zelftest geslaagd")


if __name__ == "__main__":
    if "--zelftest" in sys.argv:
        zelftest()
    else:
        bouw()
