#!/usr/bin/env python3
"""Leest de EML-bestanden van de Kiesraad (EML-NL, gebaseerd op OASIS EML 5).

Vier soorten bestanden doen ertoe:
  110a  Verkiezingsdefinitie  het aantal zetels
  510b  Telling            stemmen per stembureau van één gemeente, per lijst en per kandidaat
  230b  Kandidatenlijsten  de namen bij de kandidaatnummers, per kieskring (of per gemeente bij GR)
  520   Resultaat          wie er gekozen is; daaruit volgen de officiële zetels

Bestandsnamen verschillen per jaar ('Telling_GR2026_Baarn', 'Telling_TK2010_gemeente_Baarn',
soms met een provincienaam ertussen). We vertrouwen daarom niet op de naam maar
op de kop van het bestand zelf: soort, verkiezing, kieskring en gemeente staan
in de eerste paar kilobyte.

Gebruik:
    python3 pijplijn/eml.py --zelftest
"""

import io
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

from gemeen import CACHE, lees_json, schrijf_json

NS = "{urn:oasis:names:tc:evs:schema:eml}"
KR = "{http://www.kiesraad.nl/extensions}"
XNL = "{urn:oasis:names:tc:ciq:xsdschema:xNL:2.0}"
XAL = "{urn:oasis:names:tc:ciq:xsdschema:xAL:2.0}"

KOP_BYTES = 8192
INDEX_VERSIE = 2

_RE_SOORT = re.compile(r'<EML\b[^>]*?\bId="([^"]+)"')
_RE_GEZAG = re.compile(r'<AuthorityIdentifier\b[^>]*?\bId="([^"]*)"[^>]*>([^<]*)<')
_RE_VERKIEZING = re.compile(r'<ElectionIdentifier\b[^>]*?\bId="([^"]*)"')
_RE_KIESKRING = re.compile(r'<ContestIdentifier\b[^>]*?\bId="([^"]*)"')
_RE_DOMEIN = re.compile(r'<(?:kr:)?ElectionDomain\b[^>]*?\bId="([^"]*)"')


def lees_kop(blok):
    """Haalt soort, verkiezing, kieskring en gemeente uit het begin van een EML-bestand."""
    tekst = blok.decode("utf-8", "replace")
    soort = _RE_SOORT.search(tekst)
    if not soort:
        return None
    gezag = _RE_GEZAG.search(tekst)
    verkiezing = _RE_VERKIEZING.search(tekst)
    kieskring = _RE_KIESKRING.search(tekst)
    domein = _RE_DOMEIN.search(tekst)
    return {
        "eml": soort.group(1),
        "gezag": gezag.group(1) if gezag else None,
        "gezag_naam": gezag.group(2).strip() if gezag else None,
        "verkiezing": verkiezing.group(1) if verkiezing else None,
        "kieskring": kieskring.group(1) if kieskring else None,
        "domein": domein.group(1) if domein else None,
    }


def _loop_zip(zip_bestand, voorvoegsel=""):
    """Geeft (pad, open-functie) voor elk xml-bestand, ook in een zip binnen een zip."""
    for info in zip_bestand.infolist():
        if info.is_dir():
            continue
        naam = info.filename
        laag = naam.lower()
        if laag.endswith(".zip"):
            binnen = zipfile.ZipFile(io.BytesIO(zip_bestand.read(info)))
            yield from _loop_zip(binnen, voorvoegsel + naam + "!")
        elif laag.endswith(".xml"):
            yield voorvoegsel + naam, (lambda z=zip_bestand, i=info: z.open(i))


def indexeer(verkiezing_id):
    """Maakt (of leest) de inhoudsopgave van alle EML-bestanden van een verkiezing.

    Het doorlopen van een paar duizend bestanden kost enkele seconden; de
    uitkomst wordt bewaard naast de zips en opnieuw gemaakt als die wijzigen.
    """
    map_ = CACHE / "bron" / verkiezing_id
    register = lees_json(map_ / "bestanden.json")
    sleutel = [INDEX_VERSIE] + [b["sha256"] for b in register["bestanden"]]
    index_pad = map_ / "index.json"
    if index_pad.exists():
        index = lees_json(index_pad)
        if index.get("sleutel") == sleutel:
            return index["bestanden"]
    bestanden = []
    for bestand in register["bestanden"]:
        with zipfile.ZipFile(map_ / bestand["naam"]) as zip_bestand:
            for pad, open_ in _loop_zip(zip_bestand):
                with open_() as f:
                    kop = lees_kop(f.read(KOP_BYTES))
                if kop:
                    bestanden.append({"zip": bestand["naam"], "pad": pad, **kop})
    schrijf_json(index_pad, {"sleutel": sleutel, "bestanden": bestanden}, compact=True)
    return bestanden


def open_bestand(verkiezing_id, ingang):
    """Opent een bestand uit de index als binaire stroom (volledig in geheugen)."""
    map_ = CACHE / "bron" / verkiezing_id
    zip_bestand = zipfile.ZipFile(map_ / ingang["zip"])
    delen = ingang["pad"].split("!")
    for deel in delen[:-1]:
        zip_bestand = zipfile.ZipFile(io.BytesIO(zip_bestand.read(deel)))
    return io.BytesIO(zip_bestand.read(delen[-1]))


def _getal(tekst):
    try:
        return int((tekst or "").strip())
    except ValueError:
        return None


def _lees_stemmen(element):
    """Leest één blok TotalVotes of ReportingUnitVotes.

    Een lijst wordt gevolgd door haar kandidaten; de kandidaat-selecties horen
    dus bij de laatst geziene lijst.
    """
    lijsten = []
    for selectie in element.findall(NS + "Selection"):
        stemmen = _getal(selectie.findtext(NS + "ValidVotes")) or 0
        lijst = selectie.find(NS + "AffiliationIdentifier")
        if lijst is not None:
            lijsten.append({
                "nr": _getal(lijst.get("Id")),
                "naam": (lijst.findtext(NS + "RegisteredName") or "").strip(),
                "stemmen": stemmen,
                "kandidaten": [],
            })
            continue
        kandidaat = selectie.find(NS + "Candidate/" + NS + "CandidateIdentifier")
        if kandidaat is not None and lijsten:
            lijsten[-1]["kandidaten"].append({"nr": _getal(kandidaat.get("Id")), "stemmen": stemmen})
    afgewezen = {a.get("ReasonCode"): _getal(a.text) or 0 for a in element.findall(NS + "RejectedVotes")}
    overig = {a.get("ReasonCode"): _getal(a.text) or 0 for a in element.findall(NS + "UncountedVotes")}
    return {
        # 'Cast' is het aantal kiesgerechtigden; op stembureauniveau is dat
        # sinds men in elk stembureau mag stemmen vaak 0 of een schatting.
        "kiesgerechtigden": _getal(element.findtext(NS + "Cast")),
        "geldig": _getal(element.findtext(NS + "TotalCounted")),
        "blanco": afgewezen.get("blanco", 0),
        "ongeldig": afgewezen.get("ongeldig", 0),
        "overig": overig,
        "lijsten": lijsten,
    }


def lees_telling(stroom):
    """Leest een Telling (510b): het gemeentetotaal en alle stembureaus."""
    telling = {"stembureaus": []}
    for gebeurtenis, element in ET.iterparse(stroom, events=("end",)):
        label = element.tag
        if label == NS + "AuthorityIdentifier":
            telling["gemeente_code"] = element.get("Id")
            telling["gemeente_naam"] = (element.text or "").strip()
        elif label == NS + "ElectionIdentifier":
            telling["verkiezing"] = element.get("Id")
            telling["soort"] = element.findtext(NS + "ElectionCategory")
            telling["subsoort"] = element.findtext(KR + "ElectionSubcategory")
            telling["datum"] = element.findtext(KR + "ElectionDate")
        elif label == NS + "ContestIdentifier":
            telling["kieskring"] = element.get("Id")
            telling["kieskring_naam"] = (element.findtext(NS + "ContestName") or "").strip() or None
        elif label == NS + "TotalVotes":
            telling["totaal"] = _lees_stemmen(element)
            element.clear()
        elif label == NS + "ReportingUnitVotes":
            bureau = _lees_stemmen(element)
            kenmerk = element.find(NS + "ReportingUnitIdentifier")
            bureau["id"] = kenmerk.get("Id") if kenmerk is not None else None
            bureau["naam_ruw"] = (kenmerk.text or "").strip() if kenmerk is not None else ""
            telling["stembureaus"].append(bureau)
            element.clear()
    return telling


def _naam(kandidaat):
    persoon = kandidaat.find(NS + "CandidateFullName/" + XNL + "PersonName")
    if persoon is None:
        return {}
    initialen = None
    for regel in persoon.findall(XNL + "NameLine"):
        if regel.get("NameType") == "Initials":
            initialen = (regel.text or "").strip()
    return {
        "initialen": initialen,
        "voornaam": (persoon.findtext(XNL + "FirstName") or "").strip() or None,
        "tussenvoegsel": (persoon.findtext(XNL + "NamePrefix") or "").strip() or None,
        "achternaam": (persoon.findtext(XNL + "LastName") or "").strip() or None,
    }


def lees_kandidatenlijst(stroom):
    """Leest Kandidatenlijsten (230b): per lijstnummer de kandidaten met naam en woonplaats."""
    lijsten = {}
    for _, element in ET.iterparse(stroom, events=("end",)):
        if element.tag != NS + "Affiliation":
            continue
        kenmerk = element.find(NS + "AffiliationIdentifier")
        if kenmerk is None:
            continue
        kandidaten = {}
        for kandidaat in element.findall(NS + "Candidate"):
            nr = _getal(kandidaat.find(NS + "CandidateIdentifier").get("Id"))
            gegevens = _naam(kandidaat)
            gegevens["woonplaats"] = (kandidaat.findtext(
                NS + "QualifyingAddress/" + XAL + "Locality/" + XAL + "LocalityName") or "").strip() or None
            kandidaten[nr] = gegevens
        gegevens_lijst = element.find(KR + "ListData")
        lijsten[_getal(kenmerk.get("Id"))] = {
            "naam": (kenmerk.findtext(NS + "RegisteredName") or "").strip(),
            "kandidaten": kandidaten,
            # Tot en met 2017 konden lijsten een lijstencombinatie aangaan;
            # lijsten met dezelfde letter hoorden bij elkaar.
            "combinatie": gegevens_lijst.get("BelongsToCombination") if gegevens_lijst is not None else None,
        }
        element.clear()
    return lijsten


def lees_definitie(stroom):
    """Leest een Verkiezingsdefinitie (110a): het aantal te verdelen zetels."""
    tekst = stroom.read().decode("utf-8", "replace")
    zetels = re.search(r"<(?:\w+:)?NumberOfSeats>\s*(\d+)\s*<", tekst)
    drempel = re.search(r"<(?:\w+:)?PreferenceThreshold>\s*(\d+)\s*<", tekst)
    return {
        "zetels": int(zetels.group(1)) if zetels else None,
        # Percentage van de kiesdeler waarmee een kandidaat met voorkeur gekozen is.
        "voorkeurdrempel": int(drempel.group(1)) if drempel else None,
    }


def lees_resultaat(stroom):
    """Leest een Resultaat (520): per lijstnummer de gekozenen.

    Het kandidaatnummer in dit bestand is de volgorde waarin iemand gekozen
    is, niet de plaats op de lijst: wie met voorkeurstemmen een ander
    voorbijgaat krijgt hier een lager nummer. Wie de gekozene op de lijst wil
    terugvinden moet dat dus op naam doen. 'Ranking' 1 betekent gekozen met
    voorkeurstemmen, 2 op lijstvolgorde.
    """
    gekozen = {}
    huidige = None
    for _, element in ET.iterparse(stroom, events=("end",)):
        if element.tag != NS + "Selection":
            continue
        lijst = element.find(NS + "AffiliationIdentifier")
        if lijst is not None:
            huidige = _getal(lijst.get("Id"))
            gekozen.setdefault(huidige, {"naam": (lijst.findtext(NS + "RegisteredName") or "").strip(), "gekozen": []})
        else:
            kandidaat = element.find(NS + "Candidate")
            if kandidaat is not None and huidige is not None and element.findtext(NS + "Elected") == "yes":
                persoon = _naam(kandidaat)
                persoon["met_voorkeur"] = element.findtext(NS + "Ranking") == "1"
                gekozen[huidige]["gekozen"].append(persoon)
        element.clear()
    return gekozen


VOORBEELD_TELLING = """<EML xmlns="urn:oasis:names:tc:evs:schema:eml" xmlns:kr="http://www.kiesraad.nl/extensions" Id="510b" SchemaVersion="5">
<ManagingAuthority><AuthorityIdentifier Id="9999">Lindehoeve</AuthorityIdentifier></ManagingAuthority>
<Count><Election><ElectionIdentifier Id="GR2026_Lindehoeve"><ElectionName>Gemeenteraad Lindehoeve 2026</ElectionName>
<ElectionCategory>GR</ElectionCategory><kr:ElectionSubcategory>GR1</kr:ElectionSubcategory><kr:ElectionDate>2026-03-18</kr:ElectionDate></ElectionIdentifier>
<Contests><Contest><ContestIdentifier Id="geen"></ContestIdentifier>
<TotalVotes>
<Selection><AffiliationIdentifier Id="1"><RegisteredName>Lijst A</RegisteredName></AffiliationIdentifier><ValidVotes>30</ValidVotes></Selection>
<Selection><Candidate><CandidateIdentifier Id="1"/></Candidate><ValidVotes>20</ValidVotes></Selection>
<Selection><Candidate><CandidateIdentifier Id="2"/></Candidate><ValidVotes>10</ValidVotes></Selection>
<Selection><AffiliationIdentifier Id="2"><RegisteredName>Lijst B</RegisteredName></AffiliationIdentifier><ValidVotes>12</ValidVotes></Selection>
<Selection><Candidate><CandidateIdentifier Id="1"/></Candidate><ValidVotes>12</ValidVotes></Selection>
<Cast>100</Cast><TotalCounted>42</TotalCounted>
<RejectedVotes ReasonCode="ongeldig">1</RejectedVotes><RejectedVotes ReasonCode="blanco">2</RejectedVotes>
<UncountedVotes ReasonCode="toegelaten kiezers">45</UncountedVotes>
</TotalVotes>
<ReportingUnitVotes><ReportingUnitIdentifier Id="9999::SB1">Stembureau Dorpshuis (postcode: 1234 AB)</ReportingUnitIdentifier>
<Selection><AffiliationIdentifier Id="1"><RegisteredName>Lijst A</RegisteredName></AffiliationIdentifier><ValidVotes>30</ValidVotes></Selection>
<Selection><Candidate><CandidateIdentifier Id="1"/></Candidate><ValidVotes>20</ValidVotes></Selection>
<Selection><Candidate><CandidateIdentifier Id="2"/></Candidate><ValidVotes>10</ValidVotes></Selection>
<Selection><AffiliationIdentifier Id="2"><RegisteredName>Lijst B</RegisteredName></AffiliationIdentifier><ValidVotes>12</ValidVotes></Selection>
<Selection><Candidate><CandidateIdentifier Id="1"/></Candidate><ValidVotes>12</ValidVotes></Selection>
<Cast>0</Cast><TotalCounted>42</TotalCounted>
<RejectedVotes ReasonCode="ongeldig">1</RejectedVotes><RejectedVotes ReasonCode="blanco">2</RejectedVotes>
</ReportingUnitVotes>
</Contest></Contests></Election></Count></EML>"""


def zelftest():
    kop = lees_kop(VOORBEELD_TELLING.encode())
    assert kop == {"eml": "510b", "gezag": "9999", "gezag_naam": "Lindehoeve",
                   "verkiezing": "GR2026_Lindehoeve", "kieskring": "geen", "domein": None}, kop
    telling = lees_telling(io.BytesIO(VOORBEELD_TELLING.encode()))
    assert telling["gemeente_code"] == "9999" and telling["subsoort"] == "GR1"
    totaal = telling["totaal"]
    assert (totaal["kiesgerechtigden"], totaal["geldig"], totaal["blanco"], totaal["ongeldig"]) == (100, 42, 2, 1)
    assert [(l["nr"], l["naam"], l["stemmen"]) for l in totaal["lijsten"]] == [(1, "Lijst A", 30), (2, "Lijst B", 12)]
    assert totaal["lijsten"][0]["kandidaten"] == [{"nr": 1, "stemmen": 20}, {"nr": 2, "stemmen": 10}]
    assert len(telling["stembureaus"]) == 1
    assert telling["stembureaus"][0]["naam_ruw"] == "Stembureau Dorpshuis (postcode: 1234 AB)"
    definitie = lees_definitie(io.BytesIO(
        b"<EML><kr:NumberOfSeats>21</kr:NumberOfSeats><kr:PreferenceThreshold>25</kr:PreferenceThreshold></EML>"))
    assert definitie == {"zetels": 21, "voorkeurdrempel": 25}, definitie
    # Resultaat: het nummer is de volgorde van verkiezing; de naam zegt wie het is.
    def gekozene(nr, achternaam, rang, gekozen="yes"):
        return (f'<Selection><Candidate><CandidateIdentifier Id="{nr}"/><CandidateFullName>'
                f'<xnl:PersonName xmlns:xnl="{XNL[1:-1]}"><xnl:NameLine NameType="Initials">A.</xnl:NameLine>'
                f'<xnl:LastName>{achternaam}</xnl:LastName></xnl:PersonName></CandidateFullName></Candidate>'
                f'<Ranking>{rang}</Ranking><Elected>{gekozen}</Elected></Selection>')
    resultaat = lees_resultaat(io.BytesIO((
        f'<EML xmlns="{NS[1:-1]}"><Result><Election><Contest>'
        '<Selection><AffiliationIdentifier Id="1"><RegisteredName>Lijst A</RegisteredName></AffiliationIdentifier><Elected>yes</Elected></Selection>'
        + gekozene(1, "Zomer", 1) + gekozene(2, "Akker", 2) + gekozene(3, "Beek", 2, "no") +
        '<Selection><AffiliationIdentifier Id="2"><RegisteredName>Lijst B</RegisteredName></AffiliationIdentifier><Elected>no</Elected></Selection>'
        '</Contest></Election></Result></EML>').encode()))
    assert [(g["achternaam"], g["met_voorkeur"]) for g in resultaat[1]["gekozen"]] == [("Zomer", True), ("Akker", False)], resultaat
    assert resultaat[2]["gekozen"] == []
    print("eml: zelftest geslaagd")


if __name__ == "__main__":
    if "--zelftest" in sys.argv:
        zelftest()
    else:
        print(__doc__)
