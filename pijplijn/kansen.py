#!/usr/bin/env python3
"""Kansenkaart: waar valt er voor een partij iets te halen, per buurt.

Leest de openbare uitvoer van de pijplijn (data/) en schrijft per partij met
een campagnedeel (zie kies_verkiezingen) een bestand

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

Gezamenlijke lijsten. Een vergelijking is alleen zuiver als de stemmen van de
partij alleen zijn: een eigen lijst, of voor een gezamenlijke partij de
optelsom van al haar onderdelen. Stond een partij ergens op een gezamenlijke
lijst met anderen, dan zijn die stemmen niet van haar alleen en tellen ze
nergens als 'haar' aandeel:

  gat            de verkiezing valt af en staat in 'gezamenlijk_landelijk',
                 met de verwijzing naar de kaart van de combinatie;
  mobilisatie    de aanhang is het aandeel van de gezamenlijke Kamerlijst,
                 verdeeld naar de verhouding van de partijen bij de
                 raadsverkiezing in die buurt ('aanhang_geschat');
  trend          geen trend als de vorige raadsverkiezing een gezamenlijke
                 lijst was; verder teruggaan zou een trend over twee
                 raadsperioden opleveren onder de naam van één.

Vooruitblik. Een gezamenlijke partij waarvan de samenvoeging is aangekondigd
('vooruitblik' in het manifest) krijgt ook een kaart als haar onderdelen bij
de laatste raadsverkiezing nog apart meededen. Die kaart rekent met de
optelsom en heeft een blok 'samenvoeging': de zetels als één lijst bij meer
of minder behoud van de opgetelde stemmen, en per buurt de bijdrage van elk
onderdeel.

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

# Een samenvoeging houdt zelden elke kiezer vast: de zetels als één lijst bij
# deze percentages behoud van de opgetelde stemmen. Hele procenten, zodat het
# afronden van de stemmen niet van een zwevende komma afhangt.
BEHOUD_PROCENT = (100, 95, 90, 85)
TOELICHTING_SAMENVOEGING = (
    "De optelsom van de onderdelen is een bovengrens en geen verwachting: een samenvoeging houdt zelden elke "
    "kiezer vast, en in de scenario's gaan de stemmen die verloren gaan naar niemand, terwijl de andere lijsten "
    "hun stemmen houden.")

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
    """De stemmen van de lijsten waarop een partij meedeed (rij op lijstvolgorde); None als ze niet meedeed.

    Let op: stond de partij op een gezamenlijke lijst (via 'gezamenlijk'), dan
    is dit de héle lijst, dus ook de stemmen van de andere partijen erop. Wie
    het aandeel van de partij zelf wil, vraagt eerst is_zuiver.
    """
    ingang = partij["lijsten"].get(verkiezing_id)
    if not ingang:
        return None
    rij = telling if telling is not None else [lijst["stemmen"] for lijst in uitslag["lijsten"]]
    return sum(rij[kolom] for kolom, lijst in enumerate(uitslag["lijsten"]) if lijst["nr"] in ingang["nrs"])


def is_zuiver(partij, verkiezing_id):
    """Zijn de stemmen bij deze verkiezing van de partij alleen?

    Ja bij een eigen lijst, en bij een gezamenlijke partij waarvan álle
    onderdelen apart meededen (de optelsom). Nee op een gezamenlijke lijst met
    anderen, en nee als een onderdeel ontbrak: dan is de som die van een
    kleinere partij.
    """
    ingang = partij["lijsten"].get(verkiezing_id)
    return bool(ingang) and ingang.get("via") != "gezamenlijk" and not ingang.get("ontbreekt")


def gezamenlijke_lijst(partij, verkiezing_id, uitslag, partijen):
    """De partij van de gezamenlijke lijst waarop deze partij bij een verkiezing stond, of None."""
    ingang = partij["lijsten"].get(verkiezing_id)
    if not ingang or ingang.get("via") != "gezamenlijk":
        return None
    lijst = next((l for l in uitslag["lijsten"] if l["nr"] in ingang["nrs"]), None)
    return partijen.get(lijst["partij"]) if lijst else None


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
    """Het aandeel van de lijsten van de partij; alleen het aandeel van de partij zelf als is_zuiver."""
    if not cijfer or not cijfer["geldig"]:
        return None
    stemmen = stemmen_van(partij, verkiezing_id, uitslag, cijfer["stemmen"])
    return None if stemmen is None else stemmen / cijfer["geldig"]


def beweeglijkheid(partijen, nu_id, nu, cijfer_nu, vorige_id, vorige, cijfer_vorige):
    """Welk deel van de stemmen van partij wisselde tussen twee verkiezingen (Pedersen-index).

    Per lijst van nu het verschil met wat dezelfde partij de vorige keer
    haalde; wat toen naar inmiddels verdwenen lijsten ging telt als verschoven.
    Lijsten van nu met dezelfde voorganger (partijen die toen samen op één
    lijst stonden) gaan samen naast die lijst: per lijst vergeleken zou de
    gezamenlijke lijst van toen twee keer tellen en lijkt een buurt
    beweeglijker dan ze is.
    """
    if not cijfer_nu or not cijfer_vorige or not cijfer_nu["geldig"] or not cijfer_vorige["geldig"]:
        return None
    groepen = {}
    for kolom, lijst in enumerate(nu["lijsten"]):
        ingang = partijen[lijst["partij"]]["lijsten"].get(vorige_id)
        sleutel = tuple(sorted(ingang["nrs"])) if ingang else ("nieuw", kolom)
        groepen.setdefault(sleutel, []).append(kolom)
    verschil, gedekt = 0.0, 0.0
    for kolommen in groepen.values():
        aandeel_nu = sum(cijfer_nu["stemmen"][kolom] for kolom in kolommen) / cijfer_nu["geldig"]
        toen = stemmen_van(partijen[nu["lijsten"][kolommen[0]]["partij"]], vorige_id, vorige, cijfer_vorige["stemmen"])
        aandeel_toen = (toen or 0) / cijfer_vorige["geldig"]
        verschil += abs(aandeel_nu - aandeel_toen)
        gedekt += aandeel_toen
    # Lijsten van toen die nu geen opvolger hebben: hun stemmen zijn verschoven.
    verschil += max(0.0, 1.0 - gedekt)
    return min(1.0, verschil / 2)


def _rond(waarde, cijfers=4):
    return None if waarde is None else round(waarde, cijfers)


def _punten(waarde):
    return None if waarde is None else round(waarde * 100, 1)


def heeft_campagnedeel(partij, raad_id):
    """Krijgt deze partij een kansenkaart bij deze (laatste) raadsverkiezing?

    Ja met een eigen lijst. Wie alleen op een gezamenlijke lijst stond niet:
    die hoort bij de lijst. Een optelsom van apart gebleven lijsten alleen als
    de samenvoeging is aangekondigd ('vooruitblik'); zo krijgt niet elke
    combinatie die ooit ergens een lijst deelde vanzelf een kaart.

    Dezelfde regel staat in partijenMetCampagnedeel (deploy/api/registerlib.mjs)
    en partijenMetDashboard (app/src/stores/sessie.ts): de api geeft toegang
    tot precies de kaarten die hier gemaakt worden. Wie hier iets verandert,
    verandert het daar ook.
    """
    ingang = partij["lijsten"].get(raad_id)
    if not ingang:
        return False
    return not ingang.get("via") or (partij.get("vooruitblik") is True and ingang["via"] == "onderdelen")


def kies_verkiezingen(manifest, partij):
    """Welke verkiezingen de kansenkaart naast elkaar legt, of None als de partij geen campagnedeel heeft.

    'landelijk' bevat per soort de laatste verkiezing waaraan de partij
    meedeed, mits zuiver (is_zuiver). Stond ze daar op een gezamenlijke lijst,
    dan valt die verkiezing af en staat ze in 'afgevallen'. We vallen niet
    terug op een oudere verkiezing met een eigen lijst: die is van vóór de
    samenwerking en zegt weinig over de aanhang van nu.
    """
    raad = [v for v in manifest["verkiezingen"] if v["soort"] == "GR"]
    if not raad:
        return None
    nu = raad[-1]
    if not heeft_campagnedeel(partij, nu["id"]):
        return None
    vorige = next((v for v in reversed(raad[:-1]) if v["id"] in partij["lijsten"]), None)
    landelijk, afgevallen = [], []
    if partij.get("soort") == "landelijk":
        for soort in ("TK", "PS", "EP"):
            laatste = next((v for v in reversed(manifest["verkiezingen"])
                            if v["soort"] == soort and v["id"] in partij["lijsten"]), None)
            if not laatste:
                continue
            if is_zuiver(partij, laatste["id"]):
                landelijk.append(laatste)
            elif partij["lijsten"][laatste["id"]].get("via") == "gezamenlijk":
                afgevallen.append(laatste)
    kamer = next((v for v in reversed(manifest["verkiezingen"]) if v["soort"] == "TK"), None)
    return {"nu": nu, "vorige": vorige, "landelijk": landelijk, "afgevallen": afgevallen, "kamer": kamer}


def _samenvoeging(partij, partijen, nu_id, nu):
    """Het blok 'samenvoeging' van een gezamenlijke kaart: de onderdelen, en de zetels als één lijst.

    Geeft (blok, kolommen per onderdeel). De scenario's vervangen de lijsten
    van de onderdelen door één lijst met een deel van hun opgetelde stemmen;
    de andere lijsten houden hun stemmen en wat verloren gaat, gaat naar
    niemand. Dat is met opzet geen voorspelling van waar die kiezers heen
    gaan: het laat zien wat er op het spel staat bij meer of minder verlies.
    """
    nrs = set(partij["lijsten"][nu_id]["nrs"])
    kolommen = {}   # onderdeel → kolommen, op lijstvolgorde
    for kolom, lijst in enumerate(nu["lijsten"]):
        if lijst["nr"] in nrs:
            kolommen.setdefault(lijst["partij"], []).append(kolom)
    onderdelen = []
    for onderdeel, eigen in kolommen.items():
        zetels = [nu["lijsten"][kolom].get("zetels") for kolom in eigen]
        onderdelen.append({
            "id": onderdeel,
            "naam": partijen[onderdeel]["naam"],
            "stemmen": sum(nu["lijsten"][kolom]["stemmen"] for kolom in eigen),
            "zetels": None if None in zetels else sum(zetels),
        })
    apart = [o["zetels"] for o in onderdelen]
    scenarios = []
    blok = nu.get("zetels")
    if blok:
        samen = {kolom for eigen in kolommen.values() for kolom in eigen}
        plek = min(samen)
        som = sum(o["stemmen"] for o in onderdelen)
        for procent in BEHOUD_PROCENT:
            stemmen = (som * procent + 50) // 100
            # De gezamenlijke lijst op de plek van het eerste onderdeel; alles daarvoor blijft
            # staan, dus die plek is ook haar plek in de proef. De volgorde beslist alleen
            # bij een gelijke stand.
            proef = [stemmen if kolom == plek else lijst["stemmen"]
                     for kolom, lijst in enumerate(nu["lijsten"]) if kolom == plek or kolom not in samen]
            marge = zetelmodule.marges(proef, blok["aantal"], blok["stelsel"])[plek]
            scenarios.append({
                "behoud": procent / 100,
                "stemmen": stemmen,
                "zetels": zetelmodule.verdeel(proef, blok["aantal"], blok["stelsel"])["zetels"][plek],
                "tot_volgende_zetel": marge["tot_volgende_zetel"],
                "marge_laatste_zetel": marge["marge_laatste_zetel"],
            })
    return {
        "onderdelen": onderdelen,
        "zetels_apart": None if None in apart else sum(apart),
        "scenarios": scenarios,
        "toelichting": TOELICHTING_SAMENVOEGING,
    }, kolommen


def bereken(manifest, uitslagen, partij):
    """De kansenkaart van één partij, of None als ze geen campagnedeel heeft."""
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

    # Landelijke verkiezingen die afvielen omdat de partij er op een gezamenlijke
    # lijst stond: de vergelijking hoort op de kaart van die combinatie. Stond ze
    # per verkiezing bij een andere combinatie, dan noemen we de eerste (Kamer
    # voor Staten voor Europa) met haar eigen verkiezingen.
    gezamenlijk_landelijk = None
    for verkiezing in keuze["afgevallen"]:
        combinatie = gezamenlijke_lijst(partij, verkiezing["id"], uitslagen[verkiezing["id"]], partijen)
        if not combinatie:
            continue
        if gezamenlijk_landelijk is None:
            gezamenlijk_landelijk = {"partij": combinatie["id"], "naam": combinatie["naam"], "verkiezingen": []}
        if combinatie["id"] == gezamenlijk_landelijk["partij"]:
            gezamenlijk_landelijk["verkiezingen"].append(verkiezing["id"])

    # Geen trend tegenover een gezamenlijke lijst: het verschil zou vooral het
    # aandeel van de andere partijen op die lijst zijn. De beweeglijkheid gaat
    # over alle lijsten in de buurt en blijft wel te berekenen.
    geen_trend = None
    if keuze["vorige"] and not is_zuiver(partij, keuze["vorige"]["id"]):
        toen_lijst = gezamenlijke_lijst(partij, keuze["vorige"]["id"], uitslagen[keuze["vorige"]["id"]], partijen)
        if toen_lijst:
            geen_trend = (f"Bij {keuze['vorige']['naam']} stond de partij op een gezamenlijke lijst "
                          f"({toen_lijst['naam']}); haar eigen aandeel van toen is niet bekend: geen trend.")
        else:
            geen_trend = (f"Bij {keuze['vorige']['naam']} deed niet elk onderdeel van de partij mee; "
                          "de uitslag van toen is niet te vergelijken: geen trend.")
    trend_gemeente = None
    if keuze["vorige"] and not geen_trend:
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

    # De Kamerlijst als maat voor de aanhang onder thuisblijvers. Was dat een
    # gezamenlijke lijst, dan verdelen we haar aandeel per buurt naar de stemmen
    # van de partijen bij de raadsverkiezing. Dat kan alleen als alle partijen
    # van die lijst toen apart meededen; anders is er geen verhouding.
    kamerlijst = None
    if keuze["kamer"] and partij.get("soort") == "landelijk":
        kamerlijst = gezamenlijke_lijst(partij, keuze["kamer"]["id"], uitslagen[keuze["kamer"]["id"]], partijen)
        if kamerlijst and not (is_zuiver(kamerlijst, nu_id) and kamerlijst["lijsten"][nu_id].get("via") == "onderdelen"):
            kamerlijst = None

    # Een gezamenlijke kaart (vooruitblik): de optelsom van lijsten die apart meededen.
    samenvoeging, kolommen_onderdeel = None, {}
    if partij["lijsten"][nu_id].get("via") == "onderdelen":
        samenvoeging, kolommen_onderdeel = _samenvoeging(partij, partijen, nu_id, nu)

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
        # Kanttekeningen gaan over de cijfers van deze buurt en drukken de zekerheid.
        # Aannames horen bij de rekenwijze: die gelden voor elke buurt even sterk en
        # zouden van de zekerheid een vlak 'beperkt' maken dat niets meer onderscheidt.
        kanttekeningen, aannames = [], []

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
                    aanhang, geschat = None, False
                    if partij.get("soort") == "landelijk" and is_zuiver(partij, kamer_id):
                        aanhang = _aandeel(partij, kamer_id, uitslagen[kamer_id], kamer)
                    elif kamerlijst:
                        samen_nu = stemmen_van(kamerlijst, nu_id, nu, cijfer["stemmen"])
                        if samen_nu:
                            deel = stemmen / samen_nu
                            aanhang = _aandeel(partij, kamer_id, uitslagen[kamer_id], kamer) * deel
                            geschat = True
                            aannames.append(
                                f"De aanhang onder thuisblijvers is een schatting: bij {keuze['kamer']['naam']} stond de "
                                f"partij op de gezamenlijke lijst {kamerlijst['naam']}. Het aandeel van die lijst in deze "
                                f"buurt is verdeeld naar de stemmen van de partijen bij {keuze['nu']['naam']}; hier is "
                                f"{round(deel * 100)}% daarvan aan deze partij toegerekend.")
                    if aanhang is None:
                        aanhang = aandeel
                    extra_thuis = max(0.0, (uitval - uitval_gemeente) * kamer["geldig"])
                    mobilisatie = {
                        "uitval": _rond(uitval),
                        "thuisblijvers": max(0, kamer["geldig"] - geldig),
                        "aanhang": _rond(aanhang),
                        "aanhang_geschat": geschat,
                        "stemmen": round(extra_thuis * aanhang),
                        "pool": round(max(0, kamer["geldig"] - geldig) * aanhang),
                    }

        trend = None
        beweeglijk = None
        if keuze["vorige"]:
            vorige_id = keuze["vorige"]["id"]
            toen_cijfer = per_verkiezing[vorige_id].get(code)
            if toen_cijfer and toen_cijfer["geldig"]:
                if geen_trend:
                    aannames.append(geen_trend)
                else:
                    toen = _aandeel(partij, vorige_id, uitslagen[vorige_id], toen_cijfer)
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
            # Waar de aanhang van een gezamenlijke kaart vandaan komt; bij een gewone partij leeg.
            "bijdragen": [{"id": onderdeel, "stemmen": sum(cijfer["stemmen"][kolom] for kolom in kolommen)}
                          for onderdeel, kolommen in kolommen_onderdeel.items()] if samenvoeging else None,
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
            "kanttekeningen": kanttekeningen + aannames,
        })
    buurten.sort(key=lambda b: (-b["potentieel"], b["code"]))

    # Afgezet tegen wat een zetel kost: dezelfde rekenkern als de zetelpagina.
    zetels = None
    blok = nu.get("zetels")
    if blok and samenvoeging:
        # Wat de onderdelen nu samen hebben, en de marges als ze als één lijst
        # al hun stemmen hadden behouden (het eerste scenario).
        als_een_lijst = samenvoeging["scenarios"][0]
        zetels = {
            "aantal": samenvoeging["zetels_apart"],
            "raad": blok["aantal"],
            "tot_volgende_zetel": als_een_lijst["tot_volgende_zetel"],
            "marge_laatste_zetel": als_een_lijst["marge_laatste_zetel"],
        }
    elif blok:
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
        "gezamenlijk_landelijk": gezamenlijk_landelijk,
        "samenvoeging": samenvoeging,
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


def _proefgemeente_gezamenlijk():
    """Twee buurten waarin partijen de ene keer apart en de andere keer samen op één lijst staan. Alles verzonnen.

    Roos en Eik: apart bij beide raadsverkiezingen, samen op één Kamerlijst;
    hun samenvoeging is aangekondigd (vooruitblik). Eik deed niet mee aan de
    Statenverkiezing. Linde en Beuk: vorige keer samen op één raadslijst, nu
    apart, en van een samenvoeging is geen sprake.
    """
    def bureau(nr, buurt, geldig, stemmen):
        return {"id": f"sb{nr:02d}", "naam": f"Bureau {nr}", "soort": "vast", "buurt": buurt, "geldig": geldig, "stemmen": stemmen}

    manifest = {
        "code": "GM9998", "telt_mee_in_buurt": ["vast"],
        "buurten": [{"code": "A", "naam": "Akkerwijk"}, {"code": "B", "naam": "Beekdal"}],
        "verkiezingen": [
            {"id": "GR1", "soort": "GR", "naam": "Raad 1"}, {"id": "PS1", "soort": "PS", "naam": "Staten 1"},
            {"id": "TK1", "soort": "TK", "naam": "Kamer 1"}, {"id": "GR2", "soort": "GR", "naam": "Raad 2"},
        ],
        "partijen": [
            {"id": "roos", "naam": "Roos", "soort": "landelijk", "lijsten": {
                "GR1": {"nrs": [1]}, "PS1": {"nrs": [1]}, "TK1": {"nrs": [1], "via": "gezamenlijk"}, "GR2": {"nrs": [1]}}},
            {"id": "eik", "naam": "Eik", "soort": "landelijk", "lijsten": {
                "GR1": {"nrs": [2]}, "TK1": {"nrs": [1], "via": "gezamenlijk"}, "GR2": {"nrs": [2]}}},
            {"id": "roos-eik", "naam": "Roos en Eik", "soort": "landelijk", "onderdelen": ["roos", "eik"], "vooruitblik": True,
             "lijsten": {"GR1": {"nrs": [1, 2], "via": "onderdelen"}, "PS1": {"nrs": [1], "via": "onderdelen", "ontbreekt": ["eik"]},
                         "TK1": {"nrs": [1]}, "GR2": {"nrs": [1, 2], "via": "onderdelen"}}},
            {"id": "dorp", "naam": "Dorpsbelang", "soort": "lokaal", "lijsten": {"GR1": {"nrs": [3]}, "GR2": {"nrs": [3]}}},
            {"id": "linde", "naam": "Linde", "soort": "landelijk", "lijsten": {
                "GR1": {"nrs": [4], "via": "gezamenlijk"}, "PS1": {"nrs": [2]}, "TK1": {"nrs": [2]}, "GR2": {"nrs": [4]}}},
            {"id": "beuk", "naam": "Beuk", "soort": "landelijk", "lijsten": {"GR1": {"nrs": [4], "via": "gezamenlijk"}, "GR2": {"nrs": [5]}}},
            {"id": "linde-beuk", "naam": "Linde / Beuk", "soort": "landelijk", "onderdelen": ["linde", "beuk"],
             "lijsten": {"GR1": {"nrs": [4]}, "PS1": {"nrs": [2], "via": "onderdelen", "ontbreekt": ["beuk"]},
                         "TK1": {"nrs": [2], "via": "onderdelen", "ontbreekt": ["beuk"]}, "GR2": {"nrs": [4, 5], "via": "onderdelen"}}},
        ],
    }
    uitslagen = {
        "GR1": {"geldig": 2000,
                "lijsten": [{"nr": 1, "partij": "roos", "stemmen": 450}, {"nr": 2, "partij": "eik", "stemmen": 250},
                            {"nr": 3, "partij": "dorp", "stemmen": 900}, {"nr": 4, "partij": "linde-beuk", "stemmen": 400}],
                "stembureaus": [bureau(1, "A", 1000, [250, 150, 400, 200]), bureau(2, "B", 1000, [200, 100, 500, 200])]},
        "PS1": {"geldig": 3000,
                "lijsten": [{"nr": 1, "partij": "roos", "stemmen": 900}, {"nr": 2, "partij": "linde", "stemmen": 2100}],
                "stembureaus": [bureau(1, "A", 1500, [600, 900]), bureau(2, "B", 1500, [300, 1200])]},
        "TK1": {"geldig": 3500,
                "lijsten": [{"nr": 1, "partij": "roos-eik", "stemmen": 1100}, {"nr": 2, "partij": "linde", "stemmen": 2400}],
                "stembureaus": [bureau(1, "A", 2000, [800, 1200]), bureau(2, "B", 1500, [300, 1200])]},
        "GR2": {"geldig": 2000, "zetels": {"aantal": 9, "stelsel": "overschotten"},
                "lijsten": [{"nr": 1, "partij": "roos", "stemmen": 400, "zetels": 2}, {"nr": 2, "partij": "eik", "stemmen": 200, "zetels": 1},
                            {"nr": 3, "partij": "dorp", "stemmen": 900, "zetels": 4}, {"nr": 4, "partij": "linde", "stemmen": 350, "zetels": 2},
                            {"nr": 5, "partij": "beuk", "stemmen": 150, "zetels": 0}],
                "stembureaus": [bureau(1, "A", 1000, [300, 100, 400, 150, 50]), bureau(2, "B", 1000, [100, 100, 500, 200, 100])]},
    }
    return manifest, uitslagen


def zelftest_gezamenlijk():
    manifest, uitslagen = _proefgemeente_gezamenlijk()
    partijen = {p["id"]: p for p in manifest["partijen"]}
    per_buurt = lambda kaart: {b["code"]: b for b in kaart["buurten"]}

    # --- Een losse partij die landelijk op een gezamenlijke lijst stond.
    roos = bereken(manifest, uitslagen, partijen["roos"])
    # De Kamerlijst was van Roos en Eik samen en valt af; de Statenlijst was van Roos alleen.
    assert roos["verkiezingen"]["landelijk"] == ["PS1"], roos["verkiezingen"]
    assert roos["gezamenlijk_landelijk"] == {"partij": "roos-eik", "naam": "Roos en Eik", "verkiezingen": ["TK1"]}
    assert roos["samenvoeging"] is None
    assert roos["gemeentecijfers"]["landelijk"] == 0.3, "alleen de eigen Statenlijst: 900 van 3000"
    per = per_buurt(roos)
    assert per["A"]["onderdelen"]["gat"]["landelijk"] == 0.4 and per["A"]["onderdelen"]["gat"]["verkiezingen"] == 1
    assert per["A"]["bijdragen"] is None
    # Akkerwijk: de gezamenlijke Kamerlijst haalde 40%; bij de raad was 300 van de 400 stemmen van Roos.
    mob = per["A"]["onderdelen"]["mobilisatie"]
    assert mob["aanhang"] == 0.3 and mob["aanhang_geschat"] is True, mob
    assert mob["pool"] == round(1000 * 0.3)
    assert any("schatting" in k and "Roos en Eik" in k and "75%" in k for k in per["A"]["kanttekeningen"]), per["A"]["kanttekeningen"]
    # Een aanname over de rekenwijze is geen twijfel aan de cijfers van de buurt.
    assert per["A"]["zekerheid"] == "redelijk"
    assert per["A"]["onderdelen"]["trend"]["punten"] == 5.0, "bij de raad stond Roos beide keren alleen: gewoon een trend"

    eik = bereken(manifest, uitslagen, partijen["eik"])
    assert eik["verkiezingen"]["landelijk"] == [] and eik["gemeentecijfers"]["landelijk"] is None
    assert eik["gezamenlijk_landelijk"]["verkiezingen"] == ["TK1"]
    assert all(b["onderdelen"]["gat"] is None for b in eik["buurten"]), "geen eigen landelijke lijst: geen gat"
    # Samen krijgen Roos en Eik precies het aandeel van de gezamenlijke lijst, niet elk het hele.
    for code, kamer in (("A", 0.4), ("B", 0.2)):
        samen = per[code]["onderdelen"]["mobilisatie"]["aanhang"] + per_buurt(eik)[code]["onderdelen"]["mobilisatie"]["aanhang"]
        assert abs(samen - kamer) < 1e-9, (code, samen)

    # --- De gezamenlijke kaart: de optelsom, met de samenvoeging als vooruitblik.
    samen = bereken(manifest, uitslagen, partijen["roos-eik"])
    # De Kamerlijst is haar eigen lijst. Bij de Staten ontbrak Eik: dat is de som van een kleinere partij.
    assert samen["verkiezingen"] == {"nu": "GR2", "vorige": "GR1", "landelijk": ["TK1"], "kamer": "TK1"}
    assert samen["gezamenlijk_landelijk"] is None
    assert samen["gemeentecijfers"]["stemmen"] == 600 and samen["gemeentecijfers"]["trend"] == -5.0
    per = per_buurt(samen)
    assert per["A"]["stemmen"] == 400 and per["A"]["bijdragen"] == [{"id": "roos", "stemmen": 300}, {"id": "eik", "stemmen": 100}]
    assert all(sum(d["stemmen"] for d in b["bijdragen"]) == b["stemmen"] for b in samen["buurten"])
    assert per["A"]["onderdelen"]["gat"]["landelijk"] == 0.4, "naast de gezamenlijke lijst is de vergelijking wel zuiver"
    assert per["A"]["onderdelen"]["mobilisatie"]["aanhang"] == 0.4 and per["A"]["onderdelen"]["mobilisatie"]["aanhang_geschat"] is False
    blok = samen["samenvoeging"]
    assert blok["onderdelen"] == [{"id": "roos", "naam": "Roos", "stemmen": 400, "zetels": 2},
                                  {"id": "eik", "naam": "Eik", "stemmen": 200, "zetels": 1}]
    assert blok["zetels_apart"] == 3 and "bovengrens" in blok["toelichting"]
    assert [(s["behoud"], s["stemmen"]) for s in blok["scenarios"]] == [(1.0, 600), (0.95, 570), (0.9, 540), (0.85, 510)]
    for scenario in blok["scenarios"]:
        # De twee lijsten zijn er één geworden; de andere lijsten houden hun stemmen.
        proef = [scenario["stemmen"], 900, 350, 150]
        assert scenario["zetels"] == zetelmodule.verdeel(proef, 9, "overschotten")["zetels"][0], scenario
        assert scenario["tot_volgende_zetel"] == zetelmodule.marges(proef, 9, "overschotten")[0]["tot_volgende_zetel"]
    # Als één lijst 600 stemmen: twee volle zetels en het grootste overschot. Geen winst tegenover 2 + 1 apart.
    assert blok["scenarios"][0]["zetels"] == 3
    assert samen["gemeentecijfers"]["zetels"] == {"aantal": 3, "raad": 9,
                                                  "tot_volgende_zetel": blok["scenarios"][0]["tot_volgende_zetel"],
                                                  "marge_laatste_zetel": blok["scenarios"][0]["marge_laatste_zetel"]}

    # --- Wie krijgt een kaart: de optelsom alleen bij een aangekondigde samenvoeging.
    assert bereken(manifest, uitslagen, partijen["linde-beuk"]) is None, "een combinatie zonder vooruitblik krijgt geen kaart"
    assert bereken(manifest, uitslagen, dict(partijen["roos-eik"], vooruitblik=False)) is None
    op_de_lijst = dict(partijen["roos"], lijsten=dict(partijen["roos"]["lijsten"], GR2={"nrs": [1], "via": "gezamenlijk"}))
    assert bereken(manifest, uitslagen, op_de_lijst) is None, "wie op een gezamenlijke lijst stond hoort bij die lijst"
    assert heeft_campagnedeel(dict(op_de_lijst, vooruitblik=True), "GR2") is False

    # --- Vorige raadsverkiezing op een gezamenlijke lijst: geen trend, wel beweeglijkheid.
    linde = bereken(manifest, uitslagen, partijen["linde"])
    assert linde["verkiezingen"]["vorige"] == "GR1" and linde["gemeentecijfers"]["trend"] is None
    assert linde["gezamenlijk_landelijk"] is None and linde["verkiezingen"]["landelijk"] == ["TK1", "PS1"]
    per = per_buurt(linde)
    assert per["A"]["onderdelen"]["trend"] is None
    assert any("gezamenlijke lijst (Linde / Beuk)" in k and "geen trend" in k for k in per["A"]["kanttekeningen"])
    # Akkerwijk: Roos +5, Eik -5, en Linde en Beuk samen precies wat hun lijst toen haalde. Per lijst
    # vergeleken zou die gezamenlijke lijst twee keer tellen en kwam hier 0,15 uit.
    assert per["A"]["onderdelen"]["beweeglijkheid"] == 0.05, per["A"]["onderdelen"]["beweeglijkheid"]
    assert per["A"]["onderdelen"]["mobilisatie"]["aanhang_geschat"] is False


def zelftest():
    zelftest_gezamenlijk()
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
    # Een gewone partij met overal een eigen lijst: niets afgevallen, niets geschat, geen samenvoeging.
    assert kaart["gezamenlijk_landelijk"] is None and kaart["samenvoeging"] is None
    assert mob["aanhang_geschat"] is False and per["B"]["bijdragen"] is None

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
