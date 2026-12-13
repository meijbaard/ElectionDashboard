#!/usr/bin/env python3
"""Controleert de gebouwde data tegen de bron en tegen zichzelf.

Een dashboard met verkiezingsuitslagen is niets waard als de cijfers niet
kloppen. Deze controles draaien na elke bouw; een fout is een reden om niet
te publiceren.

  1. Sommen     stembureaus tellen op tot het gemeentetotaal, kandidaten tot
                hun lijst, lijsten tot de geldige stemmen.
  2. Vorm       elke lijst heeft een partij, elk stembureau een buurt of een
                regel in het dekkingsrapport, opkomst tussen 0 en 100%.
  3. Zetels     de berekende verdeling is de officiële uitslag, of de
                afwijking is verklaard (loting).
  4. Regressie  de cijfers van het oude dashboard (totaal_stemuitslagen.csv,
                met de hand opgebouwd) komen overeen met de nieuwe.
  5. Landelijk  (--landelijk) de zetelberekening voor álle gemeenten en alle
                raadsverkiezingen naast de officiële uitslag. Duurt een minuut.

Gebruik:
    python3 pijplijn/controleren.py
    python3 pijplijn/controleren.py --landelijk
    python3 pijplijn/controleren.py --zelftest
"""

import csv
import re
import sys

import bron
import stembureaus as sb
import zetels as zetelmodule
from gemeen import CACHE, DATA, WORTEL, gemeenten, lees_json, verkiezingen
from partijen import Register, kaal, zonder_haakjes

OUD_CSV = WORTEL / "totaal_stemuitslagen.csv"


class Rapport:
    def __init__(self):
        self.fouten, self.meldingen, self.geteld = [], [], 0

    def toets(self, voorwaarde, tekst):
        self.geteld += 1
        if not voorwaarde:
            self.fouten.append(tekst)
        return voorwaarde

    def meld(self, tekst):
        self.meldingen.append(tekst)


def heeft_bron(verkiezing_id):
    """Staan de bronbestanden van deze verkiezing in de cache?

    Zonder cache (een verse checkout, CI) draaien alleen de controles op de
    gebouwde data zelf; de vergelijking met de bron vraagt eerst ophalen.py.
    """
    return (CACHE / "bron" / verkiezing_id / "bestanden.json").exists()


# --- 1. sommen in de bron --------------------------------------------------

def controleer_bron(telling, waar, rapport):
    """De telling zelf: kloppen de optellingen in het bestand van de Kiesraad?"""
    totaal = telling["totaal"]
    bureaus = telling["stembureaus"]
    rapport.toets(sum(l["stemmen"] for l in totaal["lijsten"]) == totaal["geldig"],
                  f"{waar}: lijsten tellen niet op tot de geldige stemmen")
    for veld in ("geldig", "blanco", "ongeldig"):
        som = sum(b[veld] or 0 for b in bureaus)
        rapport.toets(som == (totaal[veld] or 0), f"{waar}: stembureaus tellen voor '{veld}' op tot {som}, "
                                                  f"het gemeentetotaal is {totaal[veld]}")
    per_lijst = {}
    for bureau in bureaus:
        for lijst in bureau["lijsten"]:
            per_lijst[lijst["nr"]] = per_lijst.get(lijst["nr"], 0) + lijst["stemmen"]
    for lijst in totaal["lijsten"]:
        rapport.toets(per_lijst.get(lijst["nr"], 0) == lijst["stemmen"],
                      f"{waar}: lijst {lijst['nr']} ({lijst['naam']}) heeft {lijst['stemmen']} stemmen, "
                      f"de stembureaus samen {per_lijst.get(lijst['nr'], 0)}")
        if lijst["kandidaten"]:
            rapport.toets(sum(k["stemmen"] for k in lijst["kandidaten"]) == lijst["stemmen"],
                          f"{waar}: kandidaten van lijst {lijst['nr']} tellen niet op tot de lijst")
    for bureau in bureaus:
        if bureau["geldig"] is not None:
            rapport.toets(sum(l["stemmen"] for l in bureau["lijsten"]) == bureau["geldig"],
                          f"{waar}: stembureau '{bureau['naam_ruw']}' telt niet op tot zijn geldige stemmen")


# --- 2 en 3. de gebouwde data ----------------------------------------------

def controleer_uitvoer(gemeente, manifest, uitslagen, rapport):
    partijen = {p["id"]: p for p in manifest["partijen"]}
    buurten = {b["code"] for b in manifest["buurten"]}
    zonder_buurt = {(r["verkiezing"], r["stembureau"]) for r in manifest["dekking"]["stembureaus_zonder_buurt"]}
    rapport.toets(len(partijen) == len(manifest["partijen"]), f"{gemeente['naam']}: dubbele partij-id's")
    for verkiezing_id, uitslag in uitslagen.items():
        waar = f"{gemeente['naam']} {verkiezing_id}"
        lijsten = uitslag["lijsten"]
        if heeft_bron(verkiezing_id):
            # De uitvoer naast de bron: geen stem mag onderweg verdwijnen.
            telling = bron.telling(verkiezing_id, gemeente["code"])
            rapport.toets([(l["nr"], l["stemmen"]) for l in lijsten] ==
                          [(l["nr"], l["stemmen"]) for l in telling["totaal"]["lijsten"]],
                          f"{waar}: lijsttotalen wijken af van de bron")
        rapport.toets(sum(l["stemmen"] for l in lijsten) == uitslag["geldig"],
                      f"{waar}: lijsten tellen niet op tot de geldige stemmen")
        for kolom, lijst in enumerate(lijsten):
            rapport.toets(lijst["partij"] in partijen, f"{waar}: lijst {lijst['nr']} heeft geen partij")
            som = sum(b["stemmen"][kolom] for b in uitslag["stembureaus"])
            rapport.toets(som == lijst["stemmen"], f"{waar}: stembureaus geven lijst {lijst['nr']} {som} stemmen, "
                                                   f"het totaal is {lijst['stemmen']}")
        for veld in ("geldig", "blanco", "ongeldig"):
            som = sum(b[veld] for b in uitslag["stembureaus"])
            rapport.toets(som == uitslag[veld], f"{waar}: '{veld}' per stembureau telt op tot {som}, totaal {uitslag[veld]}")
        ids = [b["id"] for b in uitslag["stembureaus"]]
        rapport.toets(len(ids) == len(set(ids)), f"{waar}: dubbele stembureau-id's")
        for bureau in uitslag["stembureaus"]:
            rapport.toets(len(bureau["stemmen"]) == len(lijsten), f"{waar}: {bureau['naam']} mist lijsten")
            rapport.toets(bureau["soort"] in sb.TOELICHTING_SOORT, f"{waar}: onbekend soort '{bureau['soort']}'")
            rapport.toets(bureau["buurt"] in buurten or (verkiezing_id, bureau["naam"]) in zonder_buurt,
                          f"{waar}: {bureau['naam']} heeft geen buurt en staat niet in het dekkingsrapport")
        for buurt, anker in uitslag.get("buurt_stemt_in", {}).items():
            rapport.toets(buurt in buurten and anker in buurten, f"{waar}: toerekening naar onbekende buurt")

        uitgebracht = uitslag["geldig"] + uitslag["blanco"] + uitslag["ongeldig"]
        if uitslag["kiesgerechtigden"]:
            opkomst = uitgebracht / uitslag["kiesgerechtigden"]
            rapport.toets(0.2 <= opkomst <= 1.0, f"{waar}: opkomst van {opkomst:.1%} is niet geloofwaardig")
        else:
            rapport.meld(f"{waar}: geen bruikbaar aantal kiesgerechtigden, dus geen opkomst")
        for aantekening in uitslag.get("aantekeningen", []):
            rapport.meld(f"{waar}: {aantekening['soort']} — {aantekening['tekst']}")

        if "zetels" in uitslag:
            blok = uitslag["zetels"]
            rapport.toets(sum(l["zetels"] for l in lijsten) == blok["aantal"],
                          f"{waar}: zetels per lijst tellen niet op tot {blok['aantal']}")
            rapport.toets(blok.get("afwijking") != "onverklaard",
                          f"{waar}: de berekende zetelverdeling wijkt onverklaard af van de officiële uitslag")
        elif verkiezing_id.startswith("GR"):
            rapport.meld(f"{waar}: geen zetels bekend")

    for partij in manifest["partijen"]:
        for verkiezing_id, ingang in partij["lijsten"].items():
            nrs = {l["nr"] for l in uitslagen[verkiezing_id]["lijsten"]}
            rapport.toets(set(ingang["nrs"]) <= nrs, f"{gemeente['naam']}: partij {partij['id']} verwijst in "
                                                     f"{verkiezing_id} naar een lijst die er niet is")


# --- 4. regressie tegen het oude dashboard ---------------------------------

def controleer_oud_csv(gemeente, uitslagen, rapport, pad=OUD_CSV):
    """Vergelijkt het handgemaakte csv-bestand van het oude dashboard met de nieuwe data."""
    if not pad.exists():
        return
    register = Register()
    vergeleken = afwijkend = 0
    volgende = {}
    with open(pad, encoding="utf-8-sig", newline="") as f:
        for rij in csv.DictReader(f):
            if "GM" + str(rij["gemeente_id"]).zfill(4) != gemeente["code"]:
                continue
            jaar, soort = rij["verkiezing"].split("_")
            verkiezing_id = soort.upper() + jaar
            uitslag = uitslagen.get(verkiezing_id)
            if uitslag is None:
                rapport.meld(f"oud csv: {verkiezing_id} staat niet in de nieuwe data")
                continue
            # Het oude bestand bevat een verminkte harde spatie ('Â'); die hoort niet bij de naam.
            naam = sb.ontleed(rij["bureau_label"].replace("Â", " ").replace("\u00a0", " "))["naam"]
            # Dezelfde naam kan twee keer voorkomen (twee stembureaus op één plek): op volgorde.
            kandidaten = [b for b in uitslag["stembureaus"] if kaal(b["naam"]) == kaal(naam)]
            teller = volgende.get((verkiezing_id, kaal(naam)), 0)
            volgende[(verkiezing_id, kaal(naam))] = teller + 1
            if teller >= len(kandidaten):
                if int(rij["total_counted"] or 0) > 0:
                    rapport.toets(False, f"oud csv {verkiezing_id}: stembureau '{naam}' ontbreekt in de nieuwe data")
                continue
            bureau = kandidaten[teller]
            verschillen = []
            if int(rij["total_counted"] or 0) != bureau["geldig"]:
                verschillen.append(f"geldig {rij['total_counted']} → {bureau['geldig']}")
            per_partij, per_naam, per_nr = {}, {}, {}
            for lijst, stemmen in zip(uitslag["lijsten"], bureau["stemmen"]):
                per_partij[lijst["partij"]] = per_partij.get(lijst["partij"], 0) + stemmen
                per_naam[kaal(zonder_haakjes(lijst["naam"]))] = stemmen
                per_nr[lijst["nr"]] = stemmen
            for kolom, waarde in rij.items():
                if kolom in ("verkiezing", "gemeente", "gemeente_id", "bureau_id", "bureau_label", "bureau_zip",
                             "total_counted", "cast", "votes_ongeldig", "votes_blanco") or not (waarde or "").strip():
                    continue
                oud = int(float(waarde))
                if oud == 0:
                    continue
                partij = register.herken(kolom)
                naamloos = re.fullmatch(r"Blanco \(lijst (\d+)\)", kolom.strip())
                if naamloos:
                    # Zo noemde het oude dashboard een lijst zonder naam.
                    nieuw = per_nr.get(int(naamloos.group(1)))
                else:
                    nieuw = per_partij.get(partij) if partij else per_naam.get(kaal(zonder_haakjes(kolom)))
                if nieuw != oud:
                    verschillen.append(f"{kolom}: {oud} → {nieuw}")
            vergeleken += 1
            if verschillen:
                afwijkend += 1
                rapport.toets(False, f"oud csv {verkiezing_id} '{naam}': " + "; ".join(verschillen[:6]))
            else:
                rapport.toets(True, "")
    rapport.meld(f"oud csv ({gemeente['naam']}): {vergeleken} stembureau-uitslagen vergeleken, {afwijkend} afwijkend")


# --- 5. landelijk ----------------------------------------------------------

def controleer_landelijk(rapport):
    """De zetelberekening voor alle gemeenten naast de officiële uitslag."""
    for verkiezing in verkiezingen():
        if verkiezing["soort"] != "GR":
            continue
        if not heeft_bron(verkiezing["id"]):
            rapport.toets(False, f"landelijk {verkiezing['id']}: geen bronbestanden in de cache (draai ophalen.py)")
            continue
        gelijk, loting, zonder = 0, [], 0
        for code in bron.gemeentecodes(verkiezing["id"]):
            telling = bron.telling(verkiezing["id"], code)
            raad = bron.raad(verkiezing["id"], telling)
            bron._tellingen.clear()   # een land vol tellingen past niet in het geheugen
            if not raad["heeft_resultaat"]:
                zonder += 1
                continue
            lijsten = telling["totaal"]["lijsten"]
            nrs = [l["nr"] for l in lijsten]
            officieel = [len(raad["gekozen"].get(nr, [])) for nr in nrs]
            combinaties = [[nrs.index(nr) for nr in groep if nr in nrs] for groep in raad["combinaties"]]
            berekend = zetelmodule.verdeel([l["stemmen"] for l in lijsten], raad["zetels"], None,
                                           [raad["kandidaten"][nr] for nr in nrs], combinaties)
            if berekend["zetels"] == officieel:
                gelijk += 1
            elif berekend["loting"]:
                loting.append(telling["gemeente_naam"])
            else:
                rapport.toets(False, f"landelijk {verkiezing['id']} {telling['gemeente_naam']}: berekend "
                                     f"{berekend['zetels']}, officieel {officieel}")
        rapport.toets(gelijk > 0, f"landelijk {verkiezing['id']}: geen enkele gemeente vergeleken")
        rapport.meld(f"landelijk {verkiezing['id']}: {gelijk} gemeenten gelijk aan de officiële uitslag, "
                     f"{len(loting)} door loting beslist ({', '.join(loting) or 'geen'}), {zonder} zonder resultaatbestand")


def controleer(landelijk=False):
    rapport = Rapport()
    for gemeente in gemeenten():
        map_ = DATA / "gemeenten" / gemeente["slug"]
        manifest = lees_json(map_ / "manifest.json")
        uitslagen = lees_json(map_ / "uitslagen.json")["verkiezingen"]
        zonder_bron = [v for v in uitslagen if not heeft_bron(v)]
        if zonder_bron:
            rapport.meld(f"{gemeente['naam']}: geen bronbestanden in de cache voor {len(zonder_bron)} verkiezingen; "
                         "de vergelijking met de bron is daarvoor overgeslagen (draai eerst ophalen.py)")
        for verkiezing_id in uitslagen:
            if heeft_bron(verkiezing_id):
                controleer_bron(bron.telling(verkiezing_id, gemeente["code"]),
                                f"{gemeente['naam']} {verkiezing_id} (bron)", rapport)
        controleer_uitvoer(gemeente, manifest, uitslagen, rapport)
        controleer_oud_csv(gemeente, uitslagen, rapport)
    if landelijk:
        controleer_landelijk(rapport)
    return rapport


def zelftest():
    rapport = Rapport()
    telling = {
        "totaal": {"geldig": 42, "blanco": 2, "ongeldig": 1, "lijsten": [
            {"nr": 1, "naam": "A", "stemmen": 30, "kandidaten": [{"nr": 1, "stemmen": 20}, {"nr": 2, "stemmen": 10}]},
            {"nr": 2, "naam": "B", "stemmen": 12, "kandidaten": []}]},
        "stembureaus": [
            {"naam_ruw": "X", "geldig": 22, "blanco": 2, "ongeldig": 0,
             "lijsten": [{"nr": 1, "stemmen": 15}, {"nr": 2, "stemmen": 7}]},
            {"naam_ruw": "Y", "geldig": 20, "blanco": 0, "ongeldig": 1,
             "lijsten": [{"nr": 1, "stemmen": 15}, {"nr": 2, "stemmen": 5}]}],
    }
    controleer_bron(telling, "toets", rapport)
    assert not rapport.fouten, rapport.fouten
    # Eén stem verschuiven moet opvallen, op drie plekken tegelijk.
    telling["stembureaus"][1]["lijsten"][1]["stemmen"] = 6
    controleer_bron(telling, "toets", rapport)
    assert len(rapport.fouten) == 2, rapport.fouten
    assert any("lijst 2" in f for f in rapport.fouten) and any("'Y'" in f for f in rapport.fouten)
    print("controleren: zelftest geslaagd")


if __name__ == "__main__":
    if "--zelftest" in sys.argv:
        zelftest()
    else:
        uitkomst = controleer(landelijk="--landelijk" in sys.argv)
        for melding in uitkomst.meldingen:
            print("  ·", melding)
        for fout in uitkomst.fouten:
            print("  FOUT", fout)
        print(f"{uitkomst.geteld} controles, {len(uitkomst.fouten)} fouten")
        sys.exit(1 if uitkomst.fouten else 0)
