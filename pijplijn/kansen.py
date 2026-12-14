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
                 rest van de gemeente, en de partij heeft er aanhang. Met twee
                 scenario's in stemmen: 'gemiddelde' (de buurt komt op de uitval
                 van de gemeente; dit is 'stemmen' en telt mee in het
                 potentieel) en 'helft' (de buurt haalt de helft van haar
                 thuisblijvers sinds de Kamerverkiezing terug, met de aanhang
                 van de partij; alleen ter vergelijking)
  trend          winst of verlies sinds de vorige raadsverkiezing, naast die
                 van de gemeente
  beweeglijkheid hoeveel van de stemmen in de buurt van partij wisselde
  landelijke_beweging
                 de trend naast die van de partij in het hele land tussen
                 dezelfde twee raadsverkiezingen (data/landelijk.json), met wat
                 de buurt bij de landelijke groei zou halen ('verwacht') en hoe
                 ver ze daarvan af zit ('afwijking'). Alleen duiding: het telt
                 niet mee in winbaar, potentieel of typering.

Landelijk is bij een raadsverkiezing het aandeel waar de partij op het
stembiljet stond ('aandeel_waar' in landelijk.json): een landelijke partij
doet niet overal mee, en over heel Nederland gedeeld zou haar groei ook
afhangen van in hoeveel gemeenten ze een lijst had. Een combinatie is de
uitzondering. Haar lijsten en die van haar onderdelen stonden in sommige
gemeenten naast elkaar; hun stemmen optellen en delen door de geldige stemmen
waar elk meedeed telt die gemeenten dubbel. Daar nemen we de aandelen over
heel Nederland opgeteld, en dat staat als aanname bij de buurt. Zonder
landelijk.json, voor een lokale partij of zonder trend is het onderdeel leeg.
Ook leeg, met een aanname bij de buurt, als een gewone partij bij de ene
raadsverkiezing in minder dan de helft zoveel gemeenten een eigen lijst had
als bij de andere (GroenLinks: 175 gemeenten in 2022, 22 in 2026): dan meet
'aandeel_waar' vooral een andere verzameling gemeenten.

Een buurt is hier een buurt met een eigen gewoon stembureau, samen met de
buurten zonder stembureau die er vermoedelijk stemmen ('bedient').

Dezelfde buurten. Stembureaus verhuizen: een buurt heeft de ene keer een
stembureau en de andere keer niet, of er komt er een bij. Het onderdeel gat
legt de raadsverkiezing daarom per landelijke verkiezing alleen naast de
buurten die bij allebei een gewoon stembureau hadden, en evenveel
('vergelijkbaar'). Ook de omzetting van landelijke aanhang in raadsstemmen
wordt per landelijke verkiezing over precies die buurten berekend: anders
deelt ze het aandeel in de ene verzameling buurten door dat in een andere, en
zit een sterke buurt die maar aan één kant meetelt als winst of verlies in de
omzetting van alle buurten. Een buurt die bij een landelijke verkiezing niet
vergelijkbaar is, krijgt dat als kanttekening mee en een lagere zekerheid.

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
onderdeel. Daarin staat ook 'landelijk_behoud': hoeveel van de optelsom bij
de laatste Kamerverkiezing met aparte lijsten de gezamenlijke lijst bij de
eerstvolgende Kamerverkiezing haalde, in de gemeente en in heel Nederland.
Dat is een gebeurde samenvoeging naast de scenario's: een ijkpunt, geen
voorspelling voor de raad.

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

# De landelijke optelsom per verkiezing (landelijk.py). Openbaar en in git; ontbreekt
# het bestand, dan blijven landelijke_beweging en landelijk_behoud leeg.
LANDELIJK_BESTAND = DATA / "landelijk.json"
# Standaardwaarde van bereken(): lees het bestand. None betekent 'geen landelijke cijfers'.
_LEES_BESTAND = object()
_landelijk_gelezen = {}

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


def vergelijkbaar(cijfer_nu, cijfer_toen):
    """Zijn de cijfers van een buurt bij twee verkiezingen naast elkaar te leggen?

    Alleen als er beide keren een gewoon stembureau stond, en evenveel. Komt er
    een stembureau bij of gaat er een weg, dan stemt er een ander deel van de
    omgeving in de buurt en is een verschil in aandeel ook een verschil in wie
    er stemde.
    """
    return bool(cijfer_nu and cijfer_toen and cijfer_nu["geldig"] and cijfer_toen["geldig"]
                and len(cijfer_nu["bureaus"]) == len(cijfer_toen["bureaus"]))


def _stembureaus(aantal):
    return "1 stembureau" if aantal == 1 else f"{aantal} stembureaus"


def niet_vergelijkbaar(naam, cijfer_nu, cijfer_toen):
    """De kanttekening bij een buurt die bij een landelijke verkiezing niet vergelijkbaar is, in gewone taal."""
    if not cijfer_toen or not cijfer_toen["geldig"]:
        return f"Bij {naam} stond hier geen stembureau: niet meegenomen in de vergelijking met landelijk."
    toen, nu = len(cijfer_toen["bureaus"]), len(cijfer_nu["bureaus"])
    return (f"Bij {naam} {'stond' if toen == 1 else 'stonden'} hier {_stembureaus(toen)}, nu {nu}: "
            "niet meegenomen in de vergelijking met landelijk.")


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


def lees_landelijk():
    """De verkiezingen uit data/landelijk.json, of None zonder bestand. Eén keer gelezen per run."""
    if "verkiezingen" not in _landelijk_gelezen:
        _landelijk_gelezen["verkiezingen"] = (lees_json(LANDELIJK_BESTAND)["verkiezingen"]
                                             if LANDELIJK_BESTAND.exists() else None)
    return _landelijk_gelezen["verkiezingen"]


def landelijk_aandeel(partij, verkiezing_id, landelijk):
    """Het landelijke aandeel van een partij bij een verkiezing, of None als ze er niet in staat.

    Een gewone partij: haar aandeel waar ze op het stembiljet stond
    ('aandeel_waar'), zodat de groei niet afhangt van het aantal gemeenten met
    een lijst. Een combinatie: de aandelen over heel Nederland van haar en haar
    onderdelen opgeteld. Hun stemmen optellen en delen door de som van hun
    'geldig_waar' telt de gemeenten waar twee van die lijsten naast elkaar
    stonden dubbel; over heel Nederland is de noemer voor allemaal dezelfde.
    """
    telling = (landelijk or {}).get(verkiezing_id)
    if not telling:
        return None
    if partij.get("onderdelen"):
        aandelen = [telling["partijen"][pid]["aandeel"] for pid in (partij["id"], *partij["onderdelen"])
                    if pid in telling["partijen"]]
        return sum(aandelen) if aandelen else None
    gevonden = telling["partijen"].get(partij["id"])
    return gevonden["aandeel_waar"] if gevonden else None


# Onder deze verhouding tussen het aantal gemeenten met een eigen lijst bij twee
# raadsverkiezingen is 'aandeel_waar' geen maat voor dezelfde partij meer.
MIN_DEELNAME = 0.5


def vergelijkbaar_landelijk(landelijk, partij, toen_id, nu_id):
    """Zegt de landelijke beweging van deze partij tussen twee verkiezingen iets? Spiegel van vergelijkbaarLandelijk in uitslag.ts.

    Bij raadsverkiezingen (bron 'gemeenten') is het landelijke aandeel dat in
    de gemeenten waar de partij een eigen lijst had. Deed ze de ene keer in veel
    minder gemeenten mee dan de andere keer, dan meet het verschil vooral wélke
    gemeenten het waren: GroenLinks stond bij de raad van 2022 in 175 gemeenten
    op het biljet en in 2026 in 22, de rest ging op in GL-PvdA-lijsten. Onder
    de helft is er geen zuivere vergelijking. Een combinatie valt hier niet
    onder: die rekent over heel Nederland, met haar onderdelen opgeteld.
    """
    if partij.get("onderdelen"):
        return True
    aantallen = deelname_gemeenten(landelijk, partij, toen_id, nu_id)
    if aantallen is None:
        return True
    return min(aantallen) >= MIN_DEELNAME * max(aantallen)


def deelname_gemeenten(landelijk, partij, toen_id, nu_id):
    """In hoeveel gemeenten de partij bij beide raadsverkiezingen meedeed, of None als dat niet van toepassing is."""
    tellingen = [(landelijk or {}).get(vid) for vid in (toen_id, nu_id)]
    if not all(t and t.get("bron") == "gemeenten" for t in tellingen):
        return None
    gevonden = [t["partijen"].get(partij["id"]) for t in tellingen]
    if not all(g and g.get("gemeenten") for g in gevonden):
        return None
    return gevonden[0]["gemeenten"], gevonden[1]["gemeenten"]


def landelijke_beweging(toen, nu, landelijk_toen, landelijk_nu):
    """De verschuiving hier naast de landelijke, en wat hier bij de landelijke groei te verwachten was.

    'verwacht' is het aandeel van toen maal de landelijke groeifactor, niet het
    aandeel van toen plus de landelijke punten: een partij die hier twee keer zo
    groot is als landelijk, wint of verliest bij dezelfde landelijke beweging
    ook ongeveer twee keer zoveel punten.
    """
    verwacht = toen * landelijk_nu / landelijk_toen
    return {"hier": _punten(nu - toen), "landelijk": _punten(landelijk_nu - landelijk_toen),
            "verwacht": _rond(verwacht), "afwijking": _punten(nu - verwacht)}


def landelijk_behoud(manifest, uitslagen, partij, landelijk):
    """Wat een eerdere samenvoeging bij de Kamer vasthield: hier en in heel Nederland, of None.

    Van de laatste Kamerverkiezing waarin de onderdelen nog apart meededen naar
    de eerste daarna met een eigen lijst (voor PRO: TK 2021 → TK 2023). Steeds
    het aandeel van de gezamenlijke lijst gedeeld door de optelsom van de
    onderdelen. Bij een Kamerverkiezing deed elke lijst overal mee, dus
    landelijk is het aandeel over heel Nederland ('aandeel').
    """
    if not landelijk:
        return None
    kamer = [v["id"] for v in manifest["verkiezingen"] if v["soort"] == "TK"]
    van = naar = None
    for plek, vid in enumerate(kamer):
        if partij["lijsten"].get(vid, {}).get("via") != "onderdelen":
            continue
        volgende = next((w for w in kamer[plek + 1:] if w in partij["lijsten"] and not partij["lijsten"][w].get("via")), None)
        if volgende:
            van, naar = vid, volgende
    # Ontbrak er toen een onderdeel, dan is de optelsom die van een kleinere partij.
    if not van or not is_zuiver(partij, van) or van not in uitslagen or naar not in uitslagen:
        return None

    def totaal(vid):
        return {"geldig": uitslagen[vid]["geldig"], "stemmen": [lijst["stemmen"] for lijst in uitslagen[vid]["lijsten"]]}

    hier_van = _aandeel(partij, van, uitslagen[van], totaal(van))
    hier_naar = _aandeel(partij, naar, uitslagen[naar], totaal(naar))
    land_van, land_naar = (landelijk.get(van) or {}).get("partijen", {}), (landelijk.get(naar) or {}).get("partijen", {})
    if not hier_van or hier_naar is None or partij["id"] not in land_naar or any(o not in land_van for o in partij["onderdelen"]):
        return None
    som_van = sum(land_van[o]["aandeel"] for o in partij["onderdelen"])
    if not som_van:
        return None
    return {"van": van, "naar": naar, "hier": _rond(hier_naar / hier_van, 3),
            "landelijk": _rond(land_naar[partij["id"]]["aandeel"] / som_van, 3)}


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
    # De Kamerverkiezing vóór deze raad (het manifest staat op datum), net als de tabel
    # 'Raad tegenover Kamer' op de openbare pagina: thuisblijvers tegenover een latere
    # Kamerverkiezing zouden kiezers tellen die pas daarna kwamen.
    voor = manifest["verkiezingen"][:manifest["verkiezingen"].index(nu)]
    kamer = next((v for v in reversed(voor) if v["soort"] == "TK"), None)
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


def bereken(manifest, uitslagen, partij, landelijk=_LEES_BESTAND):
    """De kansenkaart van één partij, of None als ze geen campagnedeel heeft.

    'landelijk' is de inhoud van 'verkiezingen' in data/landelijk.json; standaard
    gelezen uit het bestand, None voor geen landelijke cijfers.
    """
    keuze = kies_verkiezingen(manifest, partij)
    if not keuze:
        return None
    if landelijk is _LEES_BESTAND:
        landelijk = lees_landelijk()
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

    # Hoe goed de partij haar landelijke aanhang in de gemeente omzet in raadsstemmen:
    # per landelijke verkiezing het raadsaandeel gedeeld door het landelijke aandeel,
    # allebei over dezelfde, vergelijkbare buurten. Over alle buurten van elke
    # verkiezing gerekend deelt de omzetting twee verschillende verzamelingen op
    # elkaar: een sterke buurt die bij de landelijke verkiezing geen stembureau had,
    # telt dan wel boven de streep mee en niet eronder, en elke andere buurt krijgt
    # een te hoge verwachting.
    vergelijking = {}   # verkiezing → {"landelijk": aandeel, "omzetting": factor}, over haar vergelijkbare buurten
    for verkiezing in keuze["landelijk"]:
        toen = per_verkiezing[verkiezing["id"]]
        gedeeld = [code for code, cijfer in cijfers_nu.items() if vergelijkbaar(cijfer, toen.get(code))]
        raad_gedeeld = _aandeel(partij, nu_id, nu, _som({code: cijfers_nu[code] for code in gedeeld}))
        landelijk_gedeeld = _aandeel(partij, verkiezing["id"], uitslagen[verkiezing["id"]],
                                     _som({code: toen[code] for code in gedeeld}))
        # Geen vergelijkbare buurt, of er landelijk geen stem gehaald: geen omzetting, en de
        # verkiezing telt voor geen enkele buurt mee.
        if raad_gedeeld is not None and landelijk_gedeeld:
            vergelijking[verkiezing["id"]] = {"landelijk": landelijk_gedeeld, "omzetting": raad_gedeeld / landelijk_gedeeld}
    # De gemeentecijfers 'landelijk' en 'omzetting' zijn het gewone gemiddelde over de
    # landelijke verkiezingen van het aandeel en de omzetting hierboven, elk over de
    # vergelijkbare buurten van die verkiezing. Ze vatten samen; de buurten rekenen per
    # verkiezing. De omzetting is dus niet de maatstaf gedeeld door 'landelijk': het
    # gemiddelde van de quotiënten is iets anders dan het quotiënt van de gemiddelden.
    landelijk_gemeente = omzetting_gemeente = None
    if vergelijking:
        landelijk_gemeente = sum(v["landelijk"] for v in vergelijking.values()) / len(vergelijking)
        omzetting_gemeente = sum(v["omzetting"] for v in vergelijking.values()) / len(vergelijking)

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
    # Ook trend, uitval en beweeglijkheid van de gemeente gaan over dezelfde buurten
    # bij beide verkiezingen, om dezelfde reden als de omzetting hierboven: een buurt
    # die er maar één keer bij is, verschuift anders het gemeentecijfer zonder dat er
    # een kiezer van gedachten veranderde. Elk cijfer neemt de buurten waarvoor het
    # ook per buurt wordt uitgerekend.
    def over(buurten, cijfers):
        return _som({code: cijfers[code] for code in buurten})

    # De landelijke beweging tussen dezelfde twee raadsverkiezingen, als duiding naast de
    # trend. Een lokale partij bestaat landelijk niet; zonder aandeel bij de vorige raad is
    # er geen groeifactor.
    landelijk_toen = landelijk_nu = None
    if keuze["vorige"] and partij.get("soort") == "landelijk":
        landelijk_toen = landelijk_aandeel(partij, keuze["vorige"]["id"], landelijk)
        landelijk_nu = landelijk_aandeel(partij, nu_id, landelijk)
    met_landelijk = bool(landelijk_toen) and landelijk_nu is not None
    # Een aanname bij de trend van elke buurt, zoals 'heel_nederland' hieronder: het
    # gaat over de rekenwijze, niet over de buurt, en drukt de zekerheid dus niet.
    selectie = None
    if met_landelijk and not vergelijkbaar_landelijk(landelijk, partij, keuze["vorige"]["id"], nu_id):
        met_landelijk = False
        toen_aantal, nu_aantal = deelname_gemeenten(landelijk, partij, keuze["vorige"]["id"], nu_id)
        selectie = (f"Landelijk deed {partij['naam']} bij {keuze['vorige']['naam']} in {toen_aantal} gemeenten mee "
                    f"en bij {keuze['nu']['naam']} in {nu_aantal}: geen zuivere landelijke vergelijking. "
                    "Het landelijke verschil zou vooral zeggen in welke gemeenten de partij een eigen lijst had.")
    heel_nederland = None
    if met_landelijk and partij.get("onderdelen"):
        heel_nederland = (f"De landelijke beweging is die van {partij['naam']} en haar onderdelen samen, als aandeel "
                          "van alle stemmen in heel Nederland: de lijsten deden niet overal mee en stonden soms in "
                          "één gemeente naast elkaar, dus alleen over het hele land tellen ze op tot één aandeel.")

    trend_gemeente = None
    beweging_gemeente = None
    beweeglijk_gemeente = None
    if keuze["vorige"]:
        vorige_id = keuze["vorige"]["id"]
        toen = per_verkiezing[vorige_id]
        # De trend per buurt bestaat zodra er toen een stembureau stond, ook bij een ander aantal.
        beide = [code for code, cijfer in cijfers_nu.items() if cijfer["geldig"] and toen.get(code) and toen[code]["geldig"]]
        if beide:
            if not geen_trend:
                nu_beide = _aandeel(partij, nu_id, nu, over(beide, cijfers_nu))
                toen_beide = _aandeel(partij, vorige_id, uitslagen[vorige_id], over(beide, toen))
                trend_gemeente = None if nu_beide is None or toen_beide is None else nu_beide - toen_beide
                if trend_gemeente is not None and met_landelijk:
                    beweging_gemeente = landelijke_beweging(toen_beide, nu_beide, landelijk_toen, landelijk_nu)
            beweeglijk_gemeente = beweeglijkheid(partijen, nu_id, nu, over(beide, cijfers_nu), vorige_id,
                                                 uitslagen[vorige_id], over(beide, toen))
    uitval_gemeente = None
    if keuze["kamer"]:
        kamer_cijfers = per_verkiezing[keuze["kamer"]["id"]]
        # De mobilisatie per buurt vraagt evenveel stembureaus als bij de Kamerverkiezing.
        gelijk = [code for code, cijfer in cijfers_nu.items() if vergelijkbaar(cijfer, kamer_cijfers.get(code))]
        if gelijk:
            uitval_gemeente = 1 - over(gelijk, cijfers_nu)["geldig"] / over(gelijk, kamer_cijfers)["geldig"]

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
        samenvoeging["landelijk_behoud"] = landelijk_behoud(manifest, uitslagen, partij, landelijk)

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
        # Zonder geldige stemmen bij de raad valt er niets te vergelijken; dat staat al bij de zekerheid.
        if keuze["landelijk"] and geldig:
            # Per landelijke verkiezing waarin de buurt vergelijkbaar is: het aandeel daar,
            # en wat dat bij de raad zou zijn met de omzetting van díe verkiezing.
            reeks, verwachtingen = [], []
            for verkiezing in keuze["landelijk"]:
                toen = per_verkiezing[verkiezing["id"]].get(code)
                if not vergelijkbaar(cijfer, toen):
                    # Dit gaat over de cijfers van deze buurt, niet over de rekenwijze: een
                    # kanttekening die de zekerheid drukt, net als bij opkomst en trend. Wie
                    # hier stemt is tussen de twee verkiezingen veranderd, en de buurt mist
                    # (een deel van) een onderdeel dat de andere buurten wel hebben. Omdat
                    # 'winbaar' het grootste van achterstand en gat is, kan haar potentieel
                    # daardoor alleen lager uitvallen: ze staat niet op gelijke voet in de
                    # rangorde, en dat hoort de lezer aan de zekerheid te zien.
                    kanttekeningen.append(niet_vergelijkbaar(verkiezing["naam"], cijfer, toen))
                    continue
                if verkiezing["id"] not in vergelijking:
                    continue
                waarde = _aandeel(partij, verkiezing["id"], uitslagen[verkiezing["id"]], toen)
                reeks.append(waarde)
                verwachtingen.append(waarde * vergelijking[verkiezing["id"]]["omzetting"])
            if reeks:
                landelijk = sum(reeks) / len(reeks)
                verwacht = sum(verwachtingen) / len(verwachtingen)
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
                    thuisblijvers = max(0, kamer["geldig"] - geldig)
                    gemiddelde = round(extra_thuis * aanhang)
                    mobilisatie = {
                        "uitval": _rond(uitval),
                        "thuisblijvers": thuisblijvers,
                        "aanhang": _rond(aanhang),
                        "aanhang_geschat": geschat,
                        "stemmen": gemiddelde,
                        "pool": round(thuisblijvers * aanhang),
                        # Twee ijkpunten voor wie wil weten wat opkomstwerk hier kan opleveren.
                        # 'gemiddelde' is bewust gelijk aan 'stemmen': het potentieel en de
                        # typering rekenen daarmee, zodat de rangorde van de buurten niet
                        # verschuift. 'helft' is een andere aanname, niet per se een grotere:
                        # de buurt haalt de helft van haar eigen thuisblijvers terug, ook als
                        # ze al zo vaak opkomt als de gemeente. Een buurt met weinig uitval
                        # kan dus wel iets onder 'helft' hebben en niets onder 'gemiddelde';
                        # bij meer dan twee keer de uitval van de gemeente is 'helft' kleiner.
                        "scenarios": [
                            {"id": "gemiddelde", "stemmen": gemiddelde},
                            {"id": "helft", "stemmen": round(0.5 * thuisblijvers * aanhang)},
                        ],
                    }

        trend = None
        beweging = None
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
                    if met_landelijk:
                        beweging = landelijke_beweging(toen, aandeel, landelijk_toen, landelijk_nu)
                        if heel_nederland:
                            aannames.append(heel_nederland)
                    elif selectie:
                        aannames.append(selectie)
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
                # Alleen duiding: telt niet mee in winbaar, potentieel of typering.
                "landelijke_beweging": beweging,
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
            "landelijke_beweging": beweging_gemeente,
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
    landelijk = lees_landelijk()
    if landelijk is None:
        print(f"kansen: {LANDELIJK_BESTAND} ontbreekt; zonder landelijke beweging (draai landelijk.py)")
    for gemeente in gemeenten():
        map_ = DATA / "gemeenten" / gemeente["slug"]
        manifest = lees_json(map_ / "manifest.json")
        uitslagen = lees_json(map_ / "uitslagen.json")["verkiezingen"]
        aantal = 0
        for partij in manifest["partijen"]:
            kaart = bereken(manifest, uitslagen, partij, landelijk)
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


def _proefgemeente_stembureaus():
    """Vijf buurten waarin de stembureaus niet elke verkiezing op dezelfde plek staan. Alles verzonnen.

    Centrum is de sterke buurt van Roos en had bij de Statenverkiezing geen
    stembureau; toen stond er een in Eikenhof, dat bij de raad geen stembureau
    heeft. Dijkzicht had bij de Staten twee stembureaus en heeft er nu één.
    """
    def bureau(nr, buurt, geldig, roos):
        return {"id": f"sb{nr:02d}", "naam": f"Bureau {nr}", "soort": "vast", "buurt": buurt, "geldig": geldig,
                "stemmen": [roos, geldig - roos]}

    manifest = {
        "code": "GM9997", "telt_mee_in_buurt": ["vast"],
        "buurten": [{"code": "A", "naam": "Akkerwijk"}, {"code": "B", "naam": "Beekdal"}, {"code": "C", "naam": "Centrum"},
                    {"code": "D", "naam": "Dijkzicht"}, {"code": "E", "naam": "Eikenhof"}],
        "verkiezingen": [
            {"id": "PS1", "soort": "PS", "naam": "Staten 1"}, {"id": "TK1", "soort": "TK", "naam": "Kamer 1"},
            {"id": "GR2", "soort": "GR", "naam": "Raad 2"},
        ],
        "partijen": [
            {"id": "roos", "naam": "Roos", "soort": "landelijk", "lijsten": {"PS1": {"nrs": [1]}, "TK1": {"nrs": [1]}, "GR2": {"nrs": [1]}}},
            {"id": "dorp", "naam": "Dorpsbelang", "soort": "lokaal", "lijsten": {"GR2": {"nrs": [2]}}},
            {"id": "eik", "naam": "Eik", "soort": "landelijk", "lijsten": {"PS1": {"nrs": [2]}, "TK1": {"nrs": [2]}}},
        ],
    }
    uitslagen = {
        "PS1": {"geldig": 4000, "lijsten": [{"nr": 1, "partij": "roos", "stemmen": 1500}, {"nr": 2, "partij": "eik", "stemmen": 2500}],
                "stembureaus": [bureau(1, "A", 1000, 250), bureau(2, "B", 1000, 250), bureau(3, "D", 500, 50),
                                bureau(4, "D", 500, 50), bureau(5, "E", 1000, 900)]},
        "TK1": {"geldig": 8000, "lijsten": [{"nr": 1, "partij": "roos", "stemmen": 4000}, {"nr": 2, "partij": "eik", "stemmen": 4000}],
                "stembureaus": [bureau(1, "A", 2000, 1000), bureau(2, "B", 2000, 800), bureau(3, "C", 2000, 1400),
                                bureau(4, "D", 2000, 800)]},
        "GR2": {"geldig": 4000, "lijsten": [{"nr": 1, "partij": "roos", "stemmen": 1000}, {"nr": 2, "partij": "dorp", "stemmen": 3000}],
                "stembureaus": [bureau(1, "A", 1000, 200), bureau(2, "B", 1000, 100), bureau(3, "C", 1000, 500),
                                bureau(4, "D", 1000, 200)]},
    }
    return manifest, uitslagen


def zelftest_stembureaus():
    """Het gat legt alleen naast elkaar wat naast elkaar te leggen is: dezelfde buurten, met evenveel stembureaus."""
    manifest, uitslagen = _proefgemeente_stembureaus()
    partijen = {p["id"]: p for p in manifest["partijen"]}
    kaart = bereken(manifest, uitslagen, partijen["roos"])
    per = {b["code"]: b for b in kaart["buurten"]}
    assert kaart["verkiezingen"]["landelijk"] == ["TK1", "PS1"] and kaart["gemeentecijfers"]["maatstaf"] == 0.25

    # Kamer: alle vier de buurten vergelijkbaar, 25% bij de raad tegen 50% landelijk: omzetting 0,5.
    # Staten: alleen Akkerwijk en Beekdal. Daar 15% bij de raad tegen 25% landelijk: omzetting 0,6.
    # Over alle buurten van elke verkiezing gerekend was het 25% tegen 37,5% (met Eikenhof, waar Roos
    # 90% haalde en waar bij de raad niemand stemt) en kreeg Beekdal een andere verwachting.
    assert kaart["gemeentecijfers"]["omzetting"] == 0.55, kaart["gemeentecijfers"]
    assert kaart["gemeentecijfers"]["landelijk"] == 0.375, "het gemiddelde van 50% (Kamer) en 25% (Staten, twee buurten)"
    gat = per["B"]["onderdelen"]["gat"]
    # Beekdal: (40% x 0,5 + 25% x 0,6) / 2 = 17,5% verwacht tegen 10% gehaald, op 1000 stemmen.
    assert gat == {"landelijk": 0.325, "verwacht": 0.175, "punten": -7.5, "stemmen": 75, "pool": 225, "verkiezingen": 2}, gat
    assert per["A"]["onderdelen"]["gat"]["verwacht"] == 0.2 and per["A"]["onderdelen"]["gat"]["stemmen"] == 0
    assert per["A"]["kanttekeningen"] == [] and per["A"]["zekerheid"] == "redelijk"

    # Centrum, de sterke buurt, had bij de Staten geen stembureau: alleen de Kamer telt, en dat staat erbij.
    gat = per["C"]["onderdelen"]["gat"]
    assert gat["verkiezingen"] == 1 and gat["landelijk"] == 0.7 and gat["verwacht"] == 0.35 and gat["stemmen"] == 0, gat
    assert per["C"]["kanttekeningen"] == ["Bij Staten 1 stond hier geen stembureau: niet meegenomen in de vergelijking met landelijk."]
    # Dijkzicht: twee stembureaus bij de Staten, nu één. Mét de Staten was het (40% + 10%) / 2 = 25% landelijk.
    gat = per["D"]["onderdelen"]["gat"]
    assert gat["verkiezingen"] == 1 and gat["landelijk"] == 0.4 and gat["verwacht"] == 0.2, gat
    assert per["D"]["kanttekeningen"] == ["Bij Staten 1 stonden hier 2 stembureaus, nu 1: niet meegenomen in de vergelijking met landelijk."]
    # Zo'n kanttekening gaat over de cijfers van de buurt zelf en drukt de zekerheid; 1000 stemmen is anders 'redelijk'.
    assert per["C"]["zekerheid"] == "beperkt" and per["D"]["zekerheid"] == "beperkt"
    assert "E" not in per, "een buurt zonder stembureau bij de raad heeft geen regel"

    # Dijkzicht ook bij de Kamer met een stembureau meer: er is niets meer te vergelijken, dus geen gat,
    # en de Kamer rekent haar omzetting over de drie buurten die overblijven (800 tegen 3200 van 6000).
    kamer = uitslagen["TK1"]["stembureaus"]
    kamer[3] = dict(kamer[3], geldig=1000, stemmen=[400, 600])
    kamer.append(dict(kamer[3], id="sb05", naam="Bureau 5"))
    kaart = bereken(manifest, uitslagen, partijen["roos"])
    per = {b["code"]: b for b in kaart["buurten"]}
    assert per["D"]["onderdelen"]["gat"] is None and per["D"]["winbaar"] == per["D"]["onderdelen"]["achterstand"]["stemmen"]
    assert [k for k in per["D"]["kanttekeningen"] if "vergelijking met landelijk" in k] == [
        "Bij Kamer 1 stonden hier 2 stembureaus, nu 1: niet meegenomen in de vergelijking met landelijk.",
        "Bij Staten 1 stonden hier 2 stembureaus, nu 1: niet meegenomen in de vergelijking met landelijk."], per["D"]["kanttekeningen"]
    assert per["C"]["onderdelen"]["gat"]["verwacht"] == 0.35, "70% x (800/3000) / (3200/6000) = 70% x 0,5"
    assert kaart["gemeentecijfers"]["omzetting"] == 0.55

    # De tekst in het enkelvoud, en de andere kant op.
    een, twee = {"geldig": 500, "bureaus": ["x"]}, {"geldig": 900, "bureaus": ["x", "y"]}
    assert niet_vergelijkbaar("Kamer 1", twee, een) == (
        "Bij Kamer 1 stond hier 1 stembureau, nu 2: niet meegenomen in de vergelijking met landelijk.")
    assert vergelijkbaar(een, een) and not vergelijkbaar(een, twee) and not vergelijkbaar(een, None)
    assert not vergelijkbaar(een, {"geldig": 0, "bureaus": ["x"]}), "een stembureau zonder stemmen is er niet"


def zelftest_landelijk():
    """De beweging hier naast de landelijke, en het behoud bij een eerdere samenvoeging. Verzonnen landelijke cijfers."""
    def partij(aandeel, aandeel_waar):
        return {"aandeel": aandeel, "aandeel_waar": aandeel_waar}

    # --- Een gewone partij: het aandeel waar ze meedeed ('aandeel_waar'), niet dat van heel het land.
    manifest, uitslagen = _proefgemeente()
    partijen = {p["id"]: p for p in manifest["partijen"]}
    landelijk = {"GR1": {"partijen": {"roos": partij(0.10, 0.20)}}, "GR2": {"partijen": {"roos": partij(0.11, 0.25)}}}
    kaart = bereken(manifest, uitslagen, partijen["roos"], landelijk)
    per = {b["code"]: b for b in kaart["buurten"]}
    # Beekdal: 40% → 30%. Landelijk 20% → 25%, groeifactor 1,25: verwacht 40% x 1,25 = 50%, dus 20 punten eronder.
    assert per["B"]["onderdelen"]["landelijke_beweging"] == {"hier": -10.0, "landelijk": 5.0, "verwacht": 0.5, "afwijking": -20.0}, \
        per["B"]["onderdelen"]["landelijke_beweging"]
    assert per["B"]["onderdelen"]["landelijke_beweging"]["hier"] == per["B"]["onderdelen"]["trend"]["punten"]
    # Akkerwijk: 40% → 50%, precies de landelijke groei.
    assert per["A"]["onderdelen"]["landelijke_beweging"] == {"hier": 10.0, "landelijk": 5.0, "verwacht": 0.5, "afwijking": 0.0}
    # De gemeente over dezelfde drie buurten: 1200 van 3000, toen en nu.
    assert kaart["gemeentecijfers"]["landelijke_beweging"] == {"hier": 0.0, "landelijk": 5.0, "verwacht": 0.5, "afwijking": -10.0}
    # Alleen duiding: zonder landelijke cijfers is de rest van de kaart precies hetzelfde.
    zonder = bereken(manifest, uitslagen, partijen["roos"], None)
    assert zonder["gemeentecijfers"]["landelijke_beweging"] is None
    assert all(b["onderdelen"]["landelijke_beweging"] is None for b in zonder["buurten"])
    for met, los in zip(kaart["buurten"], zonder["buurten"]):
        for veld in ("code", "winbaar", "mobiliseerbaar", "potentieel", "typering", "zekerheid", "kanttekeningen"):
            assert met[veld] == los[veld], (veld, met[veld], los[veld])
    assert kaart["totaal"] == zonder["totaal"]
    # Niet bij beide raadsverkiezingen in landelijk.json: geen groeifactor.
    alleen_nu = {"GR2": landelijk["GR2"]}
    assert all(b["onderdelen"]["landelijke_beweging"] is None for b in bereken(manifest, uitslagen, partijen["roos"], alleen_nu)["buurten"])
    # Een lokale partij bestaat landelijk niet, ook niet als er toevallig een id in het bestand staat.
    lokaal = bereken(manifest, uitslagen, partijen["dorp"], dict(landelijk, GR1={"partijen": {"dorp": partij(0.1, 0.1)}}))
    assert lokaal["gemeentecijfers"]["landelijke_beweging"] is None
    assert all(b["onderdelen"]["landelijke_beweging"] is None for b in lokaal["buurten"])

    # --- Selectie-effect: bij raadsverkiezingen telt in hoeveel gemeenten de partij een eigen lijst had.
    def raad(aandeel_waar, gemeenten):
        return {"aandeel": 0.05, "aandeel_waar": aandeel_waar, "gemeenten": gemeenten}
    def telling(**partijen_):
        return {"bron": "gemeenten", "partijen": partijen_}
    roos = partijen["roos"]
    # 175 tegen 22 gemeenten (GroenLinks 2022 → 2026): onder de helft, geen zuivere vergelijking.
    weinig = {"GR1": telling(roos=raad(0.20, 175)), "GR2": telling(roos=raad(0.25, 22))}
    assert not vergelijkbaar_landelijk(weinig, roos, "GR1", "GR2")
    assert not vergelijkbaar_landelijk(weinig, roos, "GR2", "GR1"), "de volgorde doet er niet toe"
    selectie = bereken(manifest, uitslagen, roos, weinig)
    assert selectie["gemeentecijfers"]["landelijke_beweging"] is None
    per = {b["code"]: b for b in selectie["buurten"]}
    assert all(b["onderdelen"]["landelijke_beweging"] is None for b in selectie["buurten"])
    # De aanname staat bij elke buurt met een trend, één keer, en de rest van de kaart verandert niet.
    verwacht_tekst = "Landelijk deed Roos bij Raad 1 in 175 gemeenten mee en bij Raad 2 in 22: geen zuivere landelijke vergelijking."
    for b in selectie["buurten"]:
        aantal = sum(k.startswith(verwacht_tekst) for k in b["kanttekeningen"])
        assert aantal == (1 if b["onderdelen"]["trend"] else 0), (b["code"], b["kanttekeningen"])
    for met, los in zip(selectie["buurten"], zonder["buurten"]):
        for veld in ("winbaar", "mobiliseerbaar", "potentieel", "typering", "zekerheid"):
            assert met[veld] == los[veld], (veld, met[veld], los[veld])
    assert per["B"]["onderdelen"]["trend"] is not None
    # Precies de helft is nog vergelijkbaar; ook zonder 'gemeenten' (Kamer, Staten) of zonder bron 'gemeenten'.
    assert vergelijkbaar_landelijk({"GR1": telling(roos=raad(0.2, 100)), "GR2": telling(roos=raad(0.2, 50))}, roos, "GR1", "GR2")
    assert not vergelijkbaar_landelijk({"GR1": telling(roos=raad(0.2, 100)), "GR2": telling(roos=raad(0.2, 49))}, roos, "GR1", "GR2")
    assert vergelijkbaar_landelijk(landelijk, roos, "GR1", "GR2")
    assert vergelijkbaar_landelijk({"GR1": {"bron": "totaaltelling", "partijen": {"roos": raad(0.2, 175)}},
                                    "GR2": telling(roos=raad(0.2, 22))}, roos, "GR1", "GR2")
    # 314 tegen 317 (VVD): gewoon de landelijke beweging.
    veel = {"GR1": telling(roos=raad(0.20, 314)), "GR2": telling(roos=raad(0.25, 317))}
    assert bereken(manifest, uitslagen, roos, veel)["gemeentecijfers"]["landelijke_beweging"] == kaart["gemeentecijfers"]["landelijke_beweging"]

    # --- Een combinatie: de aandelen over heel Nederland van haar en haar onderdelen opgeteld.
    manifest, uitslagen = _proefgemeente_gezamenlijk()
    partijen = {p["id"]: p for p in manifest["partijen"]}
    # 'aandeel_waar' is met opzet anders: wie dat zou optellen komt niet op dezelfde getallen.
    landelijk = {
        "GR1": {"partijen": {"roos": partij(0.05, 0.30), "eik": partij(0.03, 0.30), "roos-eik": partij(0.01, 0.40)}},
        "GR2": {"partijen": {"roos": partij(0.06, 0.30), "eik": partij(0.02, 0.30), "roos-eik": partij(0.04, 0.40)}},
    }
    samen = bereken(manifest, uitslagen, partijen["roos-eik"], landelijk)
    per = {b["code"]: b for b in samen["buurten"]}
    # Landelijk 9% → 12%, groeifactor 4/3. Akkerwijk 40% → 40%: verwacht 53,3%.
    assert per["A"]["onderdelen"]["landelijke_beweging"] == {"hier": 0.0, "landelijk": 3.0, "verwacht": 0.5333, "afwijking": -13.3}, \
        per["A"]["onderdelen"]["landelijke_beweging"]
    # De gemeente: 700 van 2000 → 600 van 2000; verwacht 35% x 4/3 = 46,7%.
    assert samen["gemeentecijfers"]["landelijke_beweging"] == {"hier": -5.0, "landelijk": 3.0, "verwacht": 0.4667, "afwijking": -16.7}
    assert any("heel Nederland" in k for k in per["A"]["kanttekeningen"]), per["A"]["kanttekeningen"]
    # Een aanname over de rekenwijze: de zekerheid van de buurt blijft wat ze was.
    assert per["A"]["zekerheid"] == {b["code"]: b for b in bereken(manifest, uitslagen, partijen["roos-eik"], None)["buurten"]}["A"]["zekerheid"]
    # Een combinatie valt niet onder de regel van het selectie-effect: ze rekent over heel Nederland.
    scheef = {vid: dict(t, bron="gemeenten", partijen={pid: dict(w, gemeenten=gem) for pid, w in t["partijen"].items()})
              for (vid, t), gem in zip(landelijk.items(), (175, 22))}
    assert vergelijkbaar_landelijk(scheef, partijen["roos-eik"], "GR1", "GR2")
    assert bereken(manifest, uitslagen, partijen["roos-eik"], scheef)["gemeentecijfers"]["landelijke_beweging"] == \
        samen["gemeentecijfers"]["landelijke_beweging"]
    # Geen trend (vorige raad op een gezamenlijke lijst), dus ook geen landelijke beweging.
    linde = bereken(manifest, uitslagen, partijen["linde"], dict(landelijk, GR1={"partijen": {"linde": partij(0.1, 0.1)}}))
    assert all(b["onderdelen"]["landelijke_beweging"] is None for b in linde["buurten"])

    # --- Behoud bij een eerdere samenvoeging. Deze proefgemeente heeft geen Kamerverkiezing met aparte
    # lijsten van Roos en Eik, dus is er niets te vergelijken.
    assert samen["samenvoeging"]["landelijk_behoud"] is None
    # Met een eerdere Kamerverkiezing waarin ze nog apart meededen.
    manifest["verkiezingen"].insert(0, {"id": "TK0", "soort": "TK", "naam": "Kamer 0"})
    partijen["roos"]["lijsten"]["TK0"] = {"nrs": [1]}
    partijen["eik"]["lijsten"]["TK0"] = {"nrs": [2]}
    partijen["roos-eik"]["lijsten"]["TK0"] = {"nrs": [1, 2], "via": "onderdelen"}
    uitslagen["TK0"] = {"geldig": 4000, "stembureaus": [],
                        "lijsten": [{"nr": 1, "partij": "roos", "stemmen": 1000}, {"nr": 2, "partij": "eik", "stemmen": 600},
                                    {"nr": 3, "partij": "linde", "stemmen": 2400}]}
    landelijk["TK0"] = {"partijen": {"roos": partij(0.10, 0.10), "eik": partij(0.06, 0.06)}}
    landelijk["TK1"] = {"partijen": {"roos-eik": partij(0.12, 0.12)}}
    samen = bereken(manifest, uitslagen, partijen["roos-eik"], landelijk)
    # Hier: 1100 van 3500 (31,4%) tegen 1600 van 4000 (40%). Landelijk: 12% tegen 10% + 6%.
    assert samen["samenvoeging"]["landelijk_behoud"] == {"van": "TK0", "naar": "TK1", "hier": 0.786, "landelijk": 0.75}, \
        samen["samenvoeging"]["landelijk_behoud"]
    # Ontbrak er toen een onderdeel, dan is de optelsom die van een kleinere partij: niets te vergelijken.
    partijen["roos-eik"]["lijsten"]["TK0"] = {"nrs": [1], "via": "onderdelen", "ontbreekt": ["eik"]}
    assert bereken(manifest, uitslagen, partijen["roos-eik"], landelijk)["samenvoeging"]["landelijk_behoud"] is None
    partijen["roos-eik"]["lijsten"]["TK0"] = {"nrs": [1, 2], "via": "onderdelen"}
    # Zonder landelijke cijfers, of als een onderdeel daar ontbreekt: leeg.
    assert bereken(manifest, uitslagen, partijen["roos-eik"], None)["samenvoeging"]["landelijk_behoud"] is None
    zonder_eik = dict(landelijk, TK0={"partijen": {"roos": partij(0.10, 0.10)}})
    assert bereken(manifest, uitslagen, partijen["roos-eik"], zonder_eik)["samenvoeging"]["landelijk_behoud"] is None
    # Een losse partij heeft geen samenvoeging.
    assert bereken(manifest, uitslagen, partijen["roos"], landelijk)["samenvoeging"] is None


def zelftest():
    zelftest_gezamenlijk()
    zelftest_stembureaus()
    zelftest_landelijk()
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
    # Scenario's: op de uitval van de gemeente (0,444 - 0,286) x 1800 x 0,6 = 171,4; de helft
    # van de 800 thuisblijvers terug met 60% aanhang = 240. Het eerste is 'stemmen' zelf.
    assert mob["scenarios"] == [{"id": "gemiddelde", "stemmen": 171}, {"id": "helft", "stemmen": 240}]
    assert mob["scenarios"][0]["stemmen"] == mob["stemmen"]
    assert per["A"]["onderdelen"]["mobilisatie"]["stemmen"] == 0, "wie minder thuisblijft dan gemiddeld heeft niets in te halen"
    assert per["B"]["onderdelen"]["trend"]["punten"] == -10.0
    # De trend van de gemeente gaat over dezelfde drie buurten in beide verkiezingen: 1200 van 3000,
    # toen en nu. Met het station erbij (dat er de vorige keer niet stond) leek het 0,6 punt winst.
    assert kaart["gemeentecijfers"]["trend"] == 0.0 and per["B"]["onderdelen"]["trend"]["relatief"] == -10.0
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
