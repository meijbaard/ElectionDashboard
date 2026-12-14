#!/usr/bin/env python3
"""Controleert de gebouwde data tegen de bron en tegen zichzelf.

Een dashboard met verkiezingsuitslagen is niets waard als de cijfers niet
kloppen. Deze controles draaien na elke bouw; een fout is een reden om niet
te publiceren.

  1. Sommen     stembureaus tellen op tot het gemeentetotaal, kandidaten tot
                hun lijst, lijsten tot de geldige stemmen.
  2. Vorm       elke lijst heeft een partij, elk stembureau een buurt of een
                regel in het dekkingsrapport, opkomst tussen 0 en 100%; een
                vooruitblik op een samenvoeging staat alleen bij een partij
                die de optelsom van andere partijen in de gemeente is en
                nooit naast een van die partijen op het stembiljet stond.
  3. Zetels     de berekende verdeling is de officiële uitslag, of de
                afwijking is verklaard (loting).
  4. Regressie  de cijfers van het oude dashboard (totaal_stemuitslagen.csv,
                met de hand opgebouwd) komen overeen met de nieuwe.
  5. Kandidaten de openbare voorkeurstemmen (kandidaten/<verkiezing>.json)
                passen op de uitslag: dezelfde lijsten, kandidaten tellen op
                tot hun lijst, per stembureau tot de lijststemmen daar, en
                het manifest noemt precies de bestanden die er zijn.
  6. Openbaar   onder data/ staat alleen wat openbaar hoort te zijn: geen
                kansenkaart en geen andere uitvoer voor ingelogde partijen.
                De landelijke optelsom (data/landelijk.json, landelijk.py)
                klopt in zichzelf: per partij stemmen <= geldige stemmen waar
                ze meedeed <= alle geldige stemmen, samen niet meer dan alle
                geldige stemmen, het aandeel is stemmen / geldig, en elke
                verkiezing staat in config/verkiezingen.json, met dezelfde
                soort. Een verkiezing uit de config die er niet in staat, wordt
                gemeld (geen fout): die krijgt geen landelijke lijn.
  7. Landelijk  (--landelijk) de zetelberekening voor álle gemeenten en alle
                raadsverkiezingen naast de officiële uitslag. Duurt een minuut.

Gebruik:
    python3 pijplijn/controleren.py
    python3 pijplijn/controleren.py --landelijk
    python3 pijplijn/controleren.py --zelftest
"""

import copy
import csv
import json
import re
import sys
import tempfile
from pathlib import Path

import bron
import stembureaus as sb
import voorkeur
import zetels as zetelmodule
from gemeen import CACHE, DATA, WORTEL, gemeenten, lees_json, verkiezingen
from partijen import Register, kaal, zonder_haakjes

OUD_CSV = WORTEL / "totaal_stemuitslagen.csv"

# Alles wat onder data/ mag staan. Wat hier niet in past is een fout: zo valt
# een bestand dat per ongeluk in de openbare map belandt meteen op.
OPENBARE_BESTANDEN = [re.compile(patroon) for patroon in (
    r"(begrippen|bronnen|index|landelijk|partijen|verkiezingen)\.json",
    r"gemeenten/[^/]+/(manifest\.json|uitslagen\.json|gebieden\.geojson|wijkprofiel\.json)",
    r"gemeenten/[^/]+/kandidaten/GR\d{4}\.json",
)]
# Deze velden staan samen alleen in de kansenkaart (kansen.py).
KENMERK_KANSENKAART = {"typeringen", "gemeentecijfers", "buurten"}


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
    controleer_vooruitblik(gemeente, manifest, rapport)


def controleer_vooruitblik(gemeente, manifest, rapport):
    """Een vooruitblik op een samenvoeging hoort alleen bij een optelsom van partijen die er zijn.

    Het veld beslist wie een kansenkaart krijgt en wie die mag zien: een lid
    van een onderdeel ziet ook de kaart van de combinatie. Een vooruitblik
    zonder onderdelen, of met een onderdeel dat de gemeente niet kent, geeft
    een kaart die niemand kan openen of toegang die nergens op slaat. En een
    vooruitblik bij een partij die naast haar 'onderdelen' op het stembiljet
    stond, is geen samenvoeging maar een andere partij: de leden van die
    onderdelen zouden haar kansenkaart kunnen openen. bouwen.py weigert zo'n
    samenvoeging in de config al; dit is het vangnet voor een manifest dat
    langs een andere weg zo is geworden.
    """
    partijen = {p["id"]: p for p in manifest["partijen"]}
    for partij in manifest["partijen"]:
        if "vooruitblik" not in partij:
            continue
        waar = f"{gemeente['naam']}: partij {partij['id']}"
        # De schil en de api vergelijken met true; een andere waarde zou daar stil 'nee' betekenen.
        rapport.toets(partij["vooruitblik"] is True, f"{waar} heeft een vooruitblik die niet true is")
        onderdelen = partij.get("onderdelen") or []
        rapport.toets(len(set(onderdelen)) >= 2,
                      f"{waar} heeft een vooruitblik maar is geen optelsom van ten minste twee partijen")
        for onderdeel in onderdelen:
            rapport.toets(onderdeel in partijen and onderdeel != partij["id"],
                          f"{waar} heeft een vooruitblik met onderdeel '{onderdeel}', dat geen partij in deze gemeente is")
            # Een kaart rekent met lijsten: een onderdeel dat zelf een optelsom is zou twee keer tellen.
            rapport.toets(not partijen.get(onderdeel, {}).get("onderdelen"),
                          f"{waar} heeft een vooruitblik met onderdeel '{onderdeel}', dat zelf een gezamenlijke partij is")
        for verkiezing_id, ingang in partij["lijsten"].items():
            if not ingang.get("via"):
                # Een eigen lijst: dan deed geen van de onderdelen daar zelf mee, want een
                # samengevoegde partij doet niet naast haar eigen onderdelen mee.
                naast = sorted(o for o in set(onderdelen) if o in partijen and o != partij["id"]
                               and verkiezing_id in partijen[o]["lijsten"]
                               and not partijen[o]["lijsten"][verkiezing_id].get("via"))
                rapport.toets(not naast, f"{waar} heeft een vooruitblik, maar had bij {verkiezing_id} een eigen lijst naast "
                                         f"die van {', '.join(naast)}: dat is geen samenvoeging van die partijen")
            if ingang.get("via") != "onderdelen":
                continue
            # De optelsom mag alleen lijsten van de eigen onderdelen bevatten, anders klopt de kaart niet.
            # Een lijst van een kleinere combinatie van die onderdelen hoort er wel bij.
            vreemd = sorted(
                p["id"] for p in manifest["partijen"]
                if p["id"] != partij["id"] and not p["lijsten"].get(verkiezing_id, {}).get("via")
                and set(p["lijsten"].get(verkiezing_id, {}).get("nrs", [])) & set(ingang["nrs"])
                and not set(p.get("onderdelen") or [p["id"]]) <= set(onderdelen))
            rapport.toets(not vreemd, f"{waar} telt in {verkiezing_id} lijsten op van {', '.join(vreemd)}, "
                                      "die geen onderdeel zijn")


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


# --- 5. kandidaten ---------------------------------------------------------

def lees_kandidaten(map_gemeente):
    """De kandidaatbestanden van een gemeente zoals ze op schijf staan: {verkiezing: inhoud}."""
    map_ = Path(map_gemeente) / voorkeur.MAP
    if not map_.is_dir():
        return {}
    bestanden = {}
    for pad in sorted(map_.glob("*.json")):
        try:
            bestanden[pad.stem] = lees_json(pad)
        except ValueError:
            # Geen geldig JSON: de vormtoets keurt het af, en de rest van het rapport komt er nog.
            bestanden[pad.stem] = None
    return bestanden


def _is_aantal(waarde):
    """Een niet-negatief geheel getal; True en False tellen in Python ook als int, hier niet."""
    return type(waarde) is int and waarde >= 0


def vormfouten_kandidaten(inhoud):
    """Wat er aan de vorm van een kandidaatbestand niet deugt; een lege lijst als alles klopt.

    De schil leest dit bestand rechtstreeks en zonder tussenlaag: een veld te
    veel is iets wat ongezien openbaar wordt, een veld te weinig een kapotte
    pagina. Daarom precies deze velden, met precies deze soorten waarden.
    """
    if inhoud is None:
        return ["het bestand is geen geldig JSON"]
    if not isinstance(inhoud, dict) or list(inhoud) != voorkeur.VELDEN_BESTAND:
        return [f"de velden horen {voorkeur.VELDEN_BESTAND} te zijn"]
    fouten = []
    drempel = inhoud["voorkeurdrempel"]
    if not (isinstance(drempel, dict) and list(drempel) == ["procent", "stemmen"]
            and drempel["procent"] in (None, voorkeur.DREMPEL_GROTE_RAAD, voorkeur.DREMPEL_KLEINE_RAAD)
            and (drempel["stemmen"] is None or type(drempel["stemmen"]) in (int, float))):
        fouten.append("'voorkeurdrempel' hoort {procent, stemmen} te zijn, met 25, 50 of niets als procent")
    if type(inhoud["heeft_namen"]) is not bool or type(inhoud["heeft_gekozenen"]) is not bool:
        fouten.append("'heeft_namen' en 'heeft_gekozenen' horen waar of onwaar te zijn")
    if not isinstance(inhoud["lijsten"], list):
        return fouten + ["'lijsten' hoort een rij te zijn"]
    for lijst in inhoud["lijsten"]:
        if not isinstance(lijst, dict) or list(lijst) != voorkeur.VELDEN_LIJST:
            fouten.append(f"een lijst heeft andere velden dan {voorkeur.VELDEN_LIJST}")
            continue
        hier = f"lijst {lijst['nr']}"
        if not (_is_aantal(lijst["nr"]) and isinstance(lijst["naam"], str) and lijst["naam"]
                and (lijst["partij"] is None or isinstance(lijst["partij"], str)) and _is_aantal(lijst["stemmen"])
                and (lijst["zetels"] is None or _is_aantal(lijst["zetels"])) and isinstance(lijst["kandidaten"], list)):
            fouten.append(f"{hier}: een veld van de lijst heeft de verkeerde soort waarde")
            continue
        for kandidaat in lijst["kandidaten"]:
            if not isinstance(kandidaat, dict) or list(kandidaat) != voorkeur.VELDEN_KANDIDAAT:
                fouten.append(f"{hier}: een kandidaat heeft andere velden dan {voorkeur.VELDEN_KANDIDAAT}")
                continue
            if not (_is_aantal(kandidaat["nr"]) and isinstance(kandidaat["naam"], str) and kandidaat["naam"].strip()
                    and (kandidaat["woonplaats"] is None or isinstance(kandidaat["woonplaats"], str))
                    and _is_aantal(kandidaat["stemmen"])
                    and all(type(kandidaat[veld]) is bool for veld in ("gekozen", "met_voorkeur", "drempel_gehaald"))
                    and isinstance(kandidaat["per_bureau"], list) and all(_is_aantal(n) for n in kandidaat["per_bureau"])):
                fouten.append(f"{hier}: kandidaat {kandidaat['nr']} heeft een veld met de verkeerde soort waarde")
    return fouten


def controleer_kandidaten(gemeente, manifest, uitslagen, bestanden, rapport, tellingen=None, bronnen=None):
    """De openbare voorkeurstemmen naast het manifest, de uitslag en (waar aanwezig) de bron.

    bestanden: {verkiezing: inhoud van kandidaten/<verkiezing>.json};
    tellingen: {verkiezing: telling uit de bron} voor de verkiezingen waarvan
    de bronbestanden in de cache staan;
    bronnen: functie (verkiezing, telling) -> (raad, namen) uit dezelfde cache,
    om namen en gekozenen naast de bron te leggen.
    """
    for regel in manifest["verkiezingen"]:
        waar = f"{gemeente['naam']} {regel['id']}"
        if "kandidaten" in regel:
            rapport.toets(regel["kandidaten"] is True and regel["soort"] == "GR",
                          f"{waar}: het manifestveld 'kandidaten' hoort alleen als true bij een raadsverkiezing")
        if regel.get("kandidaten"):
            rapport.toets(regel["id"] in bestanden, f"{waar}: het manifest belooft een kandidaatbestand dat er niet is")
        else:
            rapport.toets(regel["id"] not in bestanden, f"{waar}: er is een kandidaatbestand dat het manifest niet noemt")
            if regel["soort"] == "GR":
                rapport.meld(f"{waar}: geen stemmen per kandidaat")

    for verkiezing_id, inhoud in bestanden.items():
        waar = f"{gemeente['naam']} {verkiezing_id} (kandidaten)"
        uitslag = uitslagen.get(verkiezing_id)
        if not rapport.toets(uitslag is not None and any(v["id"] == verkiezing_id for v in manifest["verkiezingen"]),
                             f"{waar}: het bestand hoort bij geen verkiezing van deze gemeente"):
            continue
        vorm = vormfouten_kandidaten(inhoud)
        for fout in vorm:
            rapport.toets(False, f"{waar}: {fout}")
        if vorm:
            continue   # met een andere vorm valt er verder niets betrouwbaar na te rekenen
        rapport.toets(True, f"{waar}: vorm")
        rapport.toets(inhoud["gemeente"] == manifest["code"] and inhoud["verkiezing"] == verkiezing_id,
                      f"{waar}: gemeente of verkiezing in het bestand klopt niet met de plek waar het staat")
        # De voorkeurdrempel opnieuw afgeleid uit de openbare uitslag: het
        # percentage uit het zetelaantal, de stemmen uit de kiesdeler.
        blok = uitslag.get("zetels") or {}
        procent = inhoud["voorkeurdrempel"]["procent"]
        if blok.get("aantal"):
            rapport.toets(procent == voorkeur.drempel_bij(blok["aantal"]),
                          f"{waar}: voorkeurdrempel {procent}% bij een raad van {blok['aantal']} zetels")
        grens = blok["kiesdeler"] * procent / 100 if blok.get("kiesdeler") and procent else None
        rapport.toets(inhoud["voorkeurdrempel"]["stemmen"] == (round(grens, 1) if grens is not None else None),
                      f"{waar}: de voorkeurdrempel in stemmen volgt niet uit de kiesdeler en het percentage")
        eigenaar = voorkeur.partij_per_lijst(manifest["partijen"], verkiezing_id)
        verwacht = [(l["nr"], l["naam"], eigenaar.get(l["nr"]), l["stemmen"], l.get("zetels")) for l in uitslag["lijsten"]]
        gevonden = [(l["nr"], l["naam"], l["partij"], l["stemmen"], l["zetels"]) for l in inhoud["lijsten"]]
        if not rapport.toets(gevonden == verwacht, f"{waar}: de lijsten (nummer, naam, partij, stemmen, zetels) "
                                                   "komen niet overeen met uitslagen.json en het manifest"):
            continue
        bureaus = uitslag["stembureaus"]
        telling = (tellingen or {}).get(verkiezing_id)
        bron_bureaus = None
        if telling is not None:
            try:
                bron_bureaus = voorkeur.lijn_bureaus_uit(telling, uitslag)
            except ValueError as fout:
                rapport.toets(False, f"{waar}: de stembureaus van de bron passen niet op de uitslag ({fout})")
        for kolom, lijst in enumerate(inhoud["lijsten"]):
            hier = f"{waar}: lijst {lijst['nr']} ({lijst['naam']})"
            kandidaten = lijst["kandidaten"]
            nrs = [k["nr"] for k in kandidaten]
            rapport.toets(len(nrs) == len(set(nrs)) and len(nrs) == uitslag["lijsten"][kolom].get("kandidaten", len(nrs)),
                          f"{hier}: dubbele kandidaatnummers of een ander aantal kandidaten dan in uitslagen.json")
            som = sum(k["stemmen"] for k in kandidaten)
            rapport.toets(som == lijst["stemmen"], f"{hier}: de kandidaten tellen op tot {som}, de lijst heeft {lijst['stemmen']}")
            volledig = True
            for kandidaat in kandidaten:
                wie = f"{hier}: kandidaat {kandidaat['nr']}"
                volledig &= rapport.toets(len(kandidaat["per_bureau"]) == len(bureaus),
                                          f"{wie} heeft {len(kandidaat['per_bureau'])} stembureaus, de uitslag {len(bureaus)}")
                rapport.toets(sum(kandidaat["per_bureau"]) == kandidaat["stemmen"],
                              f"{wie}: de stembureaus tellen op tot {sum(kandidaat['per_bureau'])}, "
                              f"het totaal is {kandidaat['stemmen']}")
                rapport.toets(kandidaat["gekozen"] or not kandidaat["met_voorkeur"],
                              f"{wie} is met voorkeurstemmen gekozen maar niet gekozen")
                # Kieswet P 15 vraagt méér stemmen dan de drempel; precies erop is niet genoeg.
                rapport.toets(kandidaat["drempel_gehaald"] == (grens is not None and kandidaat["stemmen"] > grens),
                              f"{wie}: 'drempel_gehaald' klopt niet met {kandidaat['stemmen']} stemmen en de voorkeurdrempel")
                rapport.toets(kandidaat["drempel_gehaald"] or not kandidaat["met_voorkeur"],
                              f"{wie} is met voorkeurstemmen gekozen zonder de voorkeurdrempel te halen")
                if not inhoud["heeft_namen"]:
                    rapport.toets(kandidaat["naam"] == f"Kandidaat {kandidaat['nr']}" and kandidaat["woonplaats"] is None,
                                  f"{wie} heeft een naam of woonplaats terwijl het bestand zegt dat de namen ontbreken")
            if volledig:
                # Zonder gelijke lengtes valt er per stembureau niets zinnigs op te tellen.
                for plek, bureau in enumerate(bureaus):
                    som = sum(k["per_bureau"][plek] for k in kandidaten)
                    rapport.toets(som == bureau["stemmen"][kolom],
                                  f"{hier}: in stembureau {bureau['naam']} tellen de kandidaten op tot {som}, "
                                  f"de lijst heeft er {bureau['stemmen'][kolom]}")
            gekozen = sum(1 for k in kandidaten if k["gekozen"])
            if inhoud["heeft_gekozenen"]:
                rapport.toets(lijst["zetels"] is None or gekozen == lijst["zetels"],
                              f"{hier}: {gekozen} gekozenen bij {lijst['zetels']} zetels")
            else:
                rapport.toets(gekozen == 0, f"{hier}: gekozenen aangeduid terwijl het bestand zegt dat ze niet bekend zijn")
            if telling is not None:
                # Naast de bron: elke kandidaat zijn eigen stemmen, in elk stembureau.
                in_bron = next((l for l in telling["totaal"]["lijsten"] if l["nr"] == lijst["nr"]), {"kandidaten": []})
                rapport.toets([(k["nr"], k["stemmen"]) for k in kandidaten] ==
                              [(k["nr"], k["stemmen"]) for k in in_bron["kandidaten"]],
                              f"{hier}: de stemmen per kandidaat wijken af van de bron")
                if bron_bureaus is not None and volledig:
                    per_bureau = [{k["nr"]: k["stemmen"] for regel in bureau["lijsten"] if regel["nr"] == lijst["nr"]
                                   for k in regel["kandidaten"]} for bureau in bron_bureaus]
                    rapport.toets(all(k["per_bureau"][plek] == per_bureau[plek].get(k["nr"], 0)
                                      for k in kandidaten for plek in range(len(bureaus))),
                                  f"{hier}: de stemmen per kandidaat per stembureau wijken af van de bron")
        if telling is not None and bronnen is not None and bron_bureaus is not None:
            # Namen, woonplaatsen en wie gekozen is staan nergens in de openbare
            # uitslag; die zijn alleen te toetsen door het bestand opnieuw uit de
            # bron samen te stellen en ernaast te leggen.
            raad, namen = bronnen(verkiezing_id, telling)
            try:
                opnieuw = {"gemeente": manifest["code"], "verkiezing": verkiezing_id,
                           **voorkeur.stel_samen(telling, raad, namen, uitslag, eigenaar)}
            except (KeyError, ValueError) as fout:
                # Bijvoorbeeld een lijst in de bron die de openbare uitslag niet kent: de cache is
                # dan nieuwer dan de gebouwde data. Een fout in het rapport, geen afgebroken controle.
                rapport.toets(False, f"{waar}: de bron past niet meer op de openbare uitslag "
                                     f"({type(fout).__name__}: {fout}); bouw de data opnieuw")
                continue
            anders = sorted(veld for veld in opnieuw if veld != "lijsten" and opnieuw[veld] != inhoud[veld])
            for nieuw_, staat in zip(opnieuw["lijsten"], inhoud["lijsten"]):
                for a, b in zip(nieuw_["kandidaten"], staat["kandidaten"]):
                    anders += [f"lijst {staat['nr']} kandidaat {b['nr']}: {veld}" for veld in a if a[veld] != b[veld]]
            rapport.toets(not anders and opnieuw == inhoud,
                          f"{waar}: het bestand wijkt af van wat de bron nu oplevert ({'; '.join(anders[:5]) or 'opbouw'})")


# --- 6. openbaar: niets afgeschermds onder data/ ---------------------------

def controleer_openbaar(map_data, rapport):
    """Onder data/ staat alleen wat iedereen mag zien.

    De map staat in git en wordt zonder inlog uitgeserveerd. De kansenkaart en
    andere uitvoer voor ingelogde partijen horen in afgeschermd/; een bestand
    dat hier niet thuishoort is daarom altijd een fout, ook als het onschuldig
    lijkt.
    """
    map_data = Path(map_data)
    for pad in sorted(p for p in map_data.rglob("*") if p.is_file()):
        plek = pad.relative_to(map_data).as_posix()
        rapport.toets(pad.name != "kansen.json" and "afgeschermd" not in pad.relative_to(map_data).parts,
                      f"data/{plek}: afgeschermde uitvoer staat in de openbare map")
        rapport.toets(any(patroon.fullmatch(plek) for patroon in OPENBARE_BESTANDEN),
                      f"data/{plek}: onbekend bestand in de openbare map")
        if pad.suffix == ".json":
            try:
                inhoud = lees_json(pad)
            except ValueError:
                rapport.toets(False, f"data/{plek}: geen geldig JSON")
                continue
            rapport.toets(not (isinstance(inhoud, dict) and KENMERK_KANSENKAART <= set(inhoud)),
                          f"data/{plek}: de inhoud is een kansenkaart en hoort achter de inlog")


def _is_telling(waarde):
    return isinstance(waarde, int) and not isinstance(waarde, bool) and waarde >= 0


def controleer_landelijke_optelsom(pad, rapport, bekende=None):
    """data/landelijk.json: de vorm, en of de sommen in zichzelf kloppen.

    Tegen de bron vergelijken kost een volle run van landelijk.py (minuten);
    wat hier staat is snel en vangt een half bijgewerkt of met de hand
    veranderd bestand. 'bekende' zijn de verkiezingen uit
    config/verkiezingen.json ({"id", "soort"}); standaard gelezen.
    """
    pad = Path(pad)
    if not pad.exists():
        # Zonder bestand rekent kansen.py zonder landelijke beweging; geen fout, wel het noemen waard.
        rapport.meld(f"{pad.name} ontbreekt: geen landelijke lijn en geen landelijke beweging (draai landelijk.py)")
        return
    soort_van = {v["id"]: v["soort"] for v in (verkiezingen() if bekende is None else bekende)}
    try:
        inhoud = lees_json(pad)
    except ValueError:
        rapport.toets(False, f"{pad.name}: geen geldig JSON")
        return
    lijst = inhoud.get("verkiezingen") if isinstance(inhoud, dict) else None
    if not rapport.toets(isinstance(lijst, dict) and lijst, f"{pad.name}: geen verkiezingen"):
        return
    # Een verkiezing die nieuw in de config staat maar nog niet is opgeteld: geen fout,
    # want de pagina's en kansen.py kunnen zonder. Wel noemen, anders mist haar
    # landelijke lijn zonder dat iemand het merkt.
    for vid in soort_van:
        if vid not in lijst:
            rapport.meld(f"{pad.name}: {vid} ontbreekt; geen landelijke cijfers voor die verkiezing (draai landelijk.py)")
    for vid, telling in lijst.items():
        waar = f"{pad.name} {vid}"
        rapport.toets(vid in soort_van, f"{waar}: geen verkiezing uit config/verkiezingen.json")
        if not rapport.toets(isinstance(telling, dict) and {"soort", "datum", "bron", "geldig", "gemeenten", "partijen"} <= set(telling),
                             f"{waar}: soort, datum, bron, geldig, gemeenten of partijen ontbreekt"):
            continue
        # De soort bepaalt welke maat de pagina's kiezen en welke verkiezingen kansen.py naast elkaar legt.
        if vid in soort_van:
            rapport.toets(telling["soort"] == soort_van[vid],
                          f"{waar}: soort {telling['soort']!r}, in config/verkiezingen.json {soort_van[vid]!r}")
        rapport.toets(telling["bron"] in ("totaaltelling", "gemeenten"), f"{waar}: onbekende bron {telling['bron']!r}")
        geldig = telling["geldig"]
        if not rapport.toets(_is_telling(geldig) and geldig > 0 and isinstance(telling["partijen"], dict),
                             f"{waar}: geen geldige stemmen of geen partijen"):
            continue
        som = 0
        for pid, p in telling["partijen"].items():
            plek = f"{waar} {pid}"
            if not rapport.toets(isinstance(p, dict) and _is_telling(p.get("stemmen")) and _is_telling(p.get("geldig_waar")),
                                 f"{plek}: stemmen of geldig_waar is geen aantal"):
                continue
            som += p["stemmen"]
            rapport.toets(p["stemmen"] <= p["geldig_waar"] <= geldig,
                          f"{plek}: stemmen {p['stemmen']} <= geldig waar ze meedeed {p['geldig_waar']} <= geldig {geldig} klopt niet")
            rapport.toets(p.get("aandeel") == round(p["stemmen"] / geldig, 5),
                          f"{plek}: aandeel {p.get('aandeel')} is niet {p['stemmen']} / {geldig}")
            if p["geldig_waar"]:
                rapport.toets(p.get("aandeel_waar") == round(p["stemmen"] / p["geldig_waar"], 5),
                              f"{plek}: aandeel_waar {p.get('aandeel_waar')} is niet {p['stemmen']} / {p['geldig_waar']}")
            if telling["bron"] == "gemeenten":
                rapport.toets(_is_telling(p.get("gemeenten")) and p["gemeenten"] <= telling["gemeenten"],
                              f"{plek}: meer gemeenten dan de verkiezing telt")
        rapport.toets(som <= geldig, f"{waar}: de partijen samen hebben {som} stemmen, meer dan de {geldig} geldige")


# --- 7. landelijk ----------------------------------------------------------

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
        tellingen = {v: bron.telling(v, gemeente["code"]) for v in uitslagen if heeft_bron(v)}
        for verkiezing_id, telling in tellingen.items():
            controleer_bron(telling, f"{gemeente['naam']} {verkiezing_id} (bron)", rapport)
        controleer_uitvoer(gemeente, manifest, uitslagen, rapport)
        controleer_kandidaten(gemeente, manifest, uitslagen, lees_kandidaten(map_), rapport, tellingen,
                              lambda v, telling: (bron.raad(v, telling), bron.kandidatenlijst(v, telling)))
        controleer_oud_csv(gemeente, uitslagen, rapport)
    controleer_openbaar(DATA, rapport)
    controleer_landelijke_optelsom(DATA / "landelijk.json", rapport)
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
    zelftest_vooruitblik()
    zelftest_kandidaten()
    zelftest_openbaar()
    zelftest_landelijke_optelsom()
    print("controleren: zelftest geslaagd")


def zelftest_vooruitblik():
    """Proefdorp: twee lokale partijen die samengaan. Eerst goed, dan telkens één ding stuk."""
    gemeente = {"code": "GM9002", "naam": "Proefdorp"}
    manifest = {"partijen": [
        {"id": "lokaal-belang", "lijsten": {"GR2026": {"nrs": [1]}}},
        {"id": "dorpspartij", "lijsten": {"GR2026": {"nrs": [2]}}},
        {"id": "oude-partij", "lijsten": {"GR2022": {"nrs": [1]}, "GR2026": {"nrs": [3]}}},
        {"id": "samen-lokaal", "onderdelen": ["lokaal-belang", "dorpspartij"], "vooruitblik": True,
         "lijsten": {"GR2026": {"nrs": [1, 2], "via": "onderdelen"}}},
        # Een optelsom zonder vooruitblik is gewoon toegestaan: niet elke gezamenlijke lijst gaat samen.
        {"id": "dorpspartij-oude-partij", "onderdelen": ["dorpspartij", "oude-partij"],
         "lijsten": {"GR2026": {"nrs": [2, 3], "via": "onderdelen"}}},
    ]}

    def fouten(wijzig=None):
        proef = copy.deepcopy(manifest)
        if wijzig:
            wijzig({p["id"]: p for p in proef["partijen"]})
        rapport = Rapport()
        controleer_vooruitblik(gemeente, proef, rapport)
        return rapport.fouten

    assert fouten() == [], fouten()
    # Vooruitblik bij een partij die geen optelsom is: er valt niets samen te voegen.
    gevonden = fouten(lambda p: p["oude-partij"].update(vooruitblik=True))
    assert gevonden == ["Proefdorp: partij oude-partij heeft een vooruitblik maar is geen optelsom van ten minste twee partijen"], gevonden
    gevonden = fouten(lambda p: p["samen-lokaal"].update(onderdelen=["lokaal-belang"]))
    assert any("geen optelsom van ten minste twee partijen" in f for f in gevonden), gevonden
    gevonden = fouten(lambda p: p["samen-lokaal"].update(vooruitblik="ja"))
    assert gevonden == ["Proefdorp: partij samen-lokaal heeft een vooruitblik die niet true is"], gevonden
    gevonden = fouten(lambda p: p["samen-lokaal"].update(onderdelen=["lokaal-belang", "verdwenen-partij"]))
    assert any("onderdeel 'verdwenen-partij', dat geen partij in deze gemeente is" in f for f in gevonden), gevonden
    gevonden = fouten(lambda p: p["samen-lokaal"].update(onderdelen=["lokaal-belang", "dorpspartij-oude-partij"]))
    assert any("dat zelf een gezamenlijke partij is" in f for f in gevonden), gevonden
    # De optelsom bevat een lijst van een partij die niet meedoet aan de samenvoeging.
    gevonden = fouten(lambda p: p["samen-lokaal"]["lijsten"]["GR2026"].update(nrs=[1, 2, 3]))
    assert gevonden == ["Proefdorp: partij samen-lokaal telt in GR2026 lijsten op van oude-partij, die geen onderdeel zijn"], gevonden
    # De samenvoeging hangt aan een partij die er niets mee te maken heeft: Oude Partij stond in 2026
    # naast Lokaal Belang en Dorpspartij op het stembiljet, en hun leden zouden haar kaart kunnen openen.
    gevonden = fouten(lambda p: p["oude-partij"].update(onderdelen=["lokaal-belang", "dorpspartij"], vooruitblik=True))
    assert gevonden == ["Proefdorp: partij oude-partij heeft een vooruitblik, maar had bij GR2026 een eigen lijst naast die van "
                        "dorpspartij, lokaal-belang: dat is geen samenvoeging van die partijen"], gevonden
    # Wel goed: de combinatie doet inmiddels onder haar eigen naam mee, en haar onderdelen staan op die lijst.
    def later(p):
        p["samen-lokaal"]["lijsten"]["GR2030"] = {"nrs": [1]}
        for onderdeel in ("lokaal-belang", "dorpspartij"):
            p[onderdeel]["lijsten"]["GR2030"] = {"nrs": [1], "via": "gezamenlijk"}
    assert fouten(later) == [], fouten(later)
    # Maar niet als een onderdeel daar toch ook zelf meedeed.
    gevonden = fouten(lambda p: (later(p), p["dorpspartij"]["lijsten"].update(GR2030={"nrs": [2]})))
    assert gevonden == ["Proefdorp: partij samen-lokaal heeft een vooruitblik, maar had bij GR2030 een eigen lijst naast die van "
                        "dorpspartij: dat is geen samenvoeging van die partijen"], gevonden


def zelftest_kandidaten():
    """Voorbeeldstad: twee lijsten, twee stembureaus, drie zetels. Eerst goed, dan telkens één ding stuk."""
    gemeente = {"code": "GM9001", "naam": "Voorbeeldstad"}
    manifest = {
        "code": "GM9001",
        "verkiezingen": [{"id": "TK2021", "soort": "TK"}, {"id": "GR2022", "soort": "GR", "kandidaten": True}],
        "partijen": [{"id": "lijst-roos", "lijsten": {"GR2022": {"nrs": [1]}, "TK2021": {"nrs": [1]}}},
                     {"id": "dorpsbelang", "lijsten": {"GR2022": {"nrs": [2]}}},
                     {"id": "roos-en-dorp", "lijsten": {"GR2022": {"nrs": [1, 2], "via": "onderdelen"}}}],
    }
    uitslagen = {
        "TK2021": {"lijsten": [{"nr": 1, "naam": "Lijst Roos", "partij": "lijst-roos", "stemmen": 40}],
                   "stembureaus": [{"naam": "Dorpshuis", "geldig": 40, "stemmen": [40]}]},
        "GR2022": {"lijsten": [{"nr": 1, "naam": "Lijst Roos", "partij": "lijst-roos", "stemmen": 30, "zetels": 2, "kandidaten": 3},
                               {"nr": 2, "naam": "Dorpsbelang", "partij": "dorpsbelang", "stemmen": 12, "zetels": 1, "kandidaten": 1}],
                   "stembureaus": [{"naam": "Dorpshuis", "geldig": 22, "stemmen": [15, 7]},
                                   {"naam": "School", "geldig": 20, "stemmen": [15, 5]}],
                   # 42 stemmen over 3 zetels: kiesdeler 14, en bij een kleine raad ligt de voorkeurdrempel op de helft.
                   "zetels": {"aantal": 3, "kiesdeler": 14.0}},
    }

    def kandidaat(nr, per_bureau, gekozen, met_voorkeur=False, achternaam="Akker"):
        return {"nr": nr, "naam": f"K. {achternaam}{nr}", "woonplaats": "Voorbeeldstad", "stemmen": sum(per_bureau),
                "gekozen": gekozen, "met_voorkeur": met_voorkeur, "drempel_gehaald": met_voorkeur, "per_bureau": per_bureau}

    goed = {"GR2022": {
        "gemeente": "GM9001", "verkiezing": "GR2022", "voorkeurdrempel": {"procent": 50, "stemmen": 7.0},
        "heeft_namen": True, "heeft_gekozenen": True,
        "lijsten": [
            {"nr": 1, "naam": "Lijst Roos", "partij": "lijst-roos", "stemmen": 30, "zetels": 2,
             "kandidaten": [kandidaat(1, [9, 8], True, True), kandidaat(2, [2, 1], False), kandidaat(3, [4, 6], True, True)]},
            {"nr": 2, "naam": "Dorpsbelang", "partij": "dorpsbelang", "stemmen": 12, "zetels": 1,
             "kandidaten": [kandidaat(1, [7, 5], True, True, "Beek")]}],
    }}
    # De bron zoals bron.raad en bron.kandidatenlijst hem geven: namen per lijst, en de gekozenen op naam.
    namen = {l["nr"]: {"kandidaten": {k["nr"]: {"initialen": "K.", "achternaam": k["naam"][3:], "woonplaats": k["woonplaats"]}
                                      for k in l["kandidaten"]}} for l in goed["GR2022"]["lijsten"]}
    raad = {"heeft_resultaat": True, "gekozen": {
        l["nr"]: [{"initialen": "K.", "achternaam": k["naam"][3:], "met_voorkeur": k["met_voorkeur"]}
                  for k in l["kandidaten"] if k["gekozen"]] for l in goed["GR2022"]["lijsten"]}}

    def bureau(naam, geldig, plek):
        return {"naam_ruw": naam, "geldig": geldig, "blanco": 0, "ongeldig": 0, "lijsten": [
            {"nr": l["nr"], "stemmen": sum(k["per_bureau"][plek] for k in l["kandidaten"]),
             "kandidaten": [{"nr": k["nr"], "stemmen": k["per_bureau"][plek]} for k in l["kandidaten"]]}
            for l in goed["GR2022"]["lijsten"]]}

    tellingen = {"GR2022": {
        "totaal": {"lijsten": [{"nr": l["nr"], "stemmen": l["stemmen"],
                                "kandidaten": [{"nr": k["nr"], "stemmen": k["stemmen"]} for k in l["kandidaten"]]}
                               for l in goed["GR2022"]["lijsten"]]},
        "stembureaus": [bureau("Dorpshuis", 22, 0), bureau("School", 20, 1)],
    }}

    def fouten(bestanden=goed, manifest_=manifest, met_bron=True, uitslagen_=uitslagen, tellingen_=tellingen):
        rapport = Rapport()
        controleer_kandidaten(gemeente, manifest_, uitslagen_, bestanden, rapport, tellingen_ if met_bron else None,
                              (lambda v, telling: (raad, namen)) if met_bron else None)
        return rapport.fouten

    assert fouten() == [], fouten()
    assert fouten(met_bron=False) == [], "zonder bronbestanden draaien de controles op de data zelf"

    def stuk(wijzig):
        bestanden = copy.deepcopy(goed)
        wijzig(bestanden["GR2022"])
        return bestanden

    # Eén stem van een kandidaat naar het andere stembureau: zijn totaal blijft kloppen,
    # maar in beide stembureaus telt de lijst niet meer op.
    verschoven = fouten(stuk(lambda b: b["lijsten"][0]["kandidaten"][0].update(per_bureau=[8, 9])), met_bron=False)
    assert len(verschoven) == 2 and all("in stembureau" in f for f in verschoven), verschoven
    # Met de bron ernaast valt dezelfde verschuiving ook daar op.
    assert any("wijken af van de bron" in f for f in fouten(stuk(lambda b: b["lijsten"][0]["kandidaten"][0].update(per_bureau=[8, 9]))))
    # Een stem erbij bij één kandidaat: de lijst en zijn stembureaus tellen niet meer op.
    erbij = fouten(stuk(lambda b: b["lijsten"][0]["kandidaten"][1].update(stemmen=4)))
    assert any("tellen op tot 31" in f for f in erbij) and any("kandidaat 2: de stembureaus tellen op tot 3" in f for f in erbij), erbij
    # Een stembureau te weinig.
    kort = fouten(stuk(lambda b: b["lijsten"][1]["kandidaten"][0].update(per_bureau=[12])))
    assert any("heeft 1 stembureaus, de uitslag 2" in f for f in kort), kort
    # Andere zetels, andere stemmen of een andere partij dan de openbare uitslag.
    for veld, waarde in (("zetels", 3), ("stemmen", 29), ("partij", "roos-en-dorp"), ("nr", 5)):
        anders = fouten(stuk(lambda b: b["lijsten"][0].update({veld: waarde})))
        assert len(anders) == 1 and "komen niet overeen met uitslagen.json" in anders[0], (veld, anders)
    # Een lijst weggelaten: het bestand hoort alle lijsten van de verkiezing te bevatten.
    assert any("komen niet overeen" in f for f in fouten(stuk(lambda b: b["lijsten"].pop())))
    # Meer gekozenen dan zetels, en gekozenen terwijl het bestand zegt dat ze onbekend zijn.
    assert any("3 gekozenen bij 2 zetels" in f for f in fouten(stuk(lambda b: b["lijsten"][0]["kandidaten"][1].update(gekozen=True))))
    assert any("niet bekend zijn" in f for f in fouten(stuk(lambda b: b.update(heeft_gekozenen=False))))
    # Het bestand op de verkeerde plek.
    assert any("klopt niet met de plek" in f for f in fouten(stuk(lambda b: b.update(gemeente="GM9002"))))

    # De vorm: een veld te veel, een veld te weinig of een verkeerde soort waarde keurt het hele bestand af.
    def kandidaat_een(b):
        return b["lijsten"][0]["kandidaten"][0]
    for wijzig, tekst in (
            (lambda b: b.update(kansen={}), "de velden horen"),
            (lambda b: b.pop("heeft_namen"), "de velden horen"),
            (lambda b: b["lijsten"][0].update(score=1), "een lijst heeft andere velden"),
            (lambda b: kandidaat_een(b).update(adres="Dorpsstraat 1"), "een kandidaat heeft andere velden"),
            (lambda b: kandidaat_een(b).pop("woonplaats"), "een kandidaat heeft andere velden"),
            (lambda b: kandidaat_een(b).update(gekozen="ja"), "verkeerde soort waarde"),
            (lambda b: kandidaat_een(b).update(naam=" "), "verkeerde soort waarde"),
            (lambda b: kandidaat_een(b).update(per_bureau=[9, "8"]), "verkeerde soort waarde"),
            (lambda b: b["voorkeurdrempel"].update(procent=30), "'voorkeurdrempel' hoort")):
        vorm = fouten(stuk(wijzig), met_bron=False)
        assert len(vorm) == 1 and tekst in vorm[0], (tekst, vorm)
    # De afgeleide velden: het percentage volgt uit het zetelaantal, de drempel uit de kiesdeler.
    assert any("voorkeurdrempel 25% bij een raad van 3 zetels" in f
               for f in fouten(stuk(lambda b: b["voorkeurdrempel"].update(procent=25, stemmen=3.5)), met_bron=False))
    assert any("volgt niet uit de kiesdeler" in f for f in fouten(stuk(lambda b: b["voorkeurdrempel"].update(stemmen=8.0)), met_bron=False))
    gehaald = fouten(stuk(lambda b: b["lijsten"][0]["kandidaten"][1].update(drempel_gehaald=True)), met_bron=False)
    assert len(gehaald) == 1 and "kandidaat 2: 'drempel_gehaald' klopt niet met 3 stemmen" in gehaald[0], gehaald
    assert any("zegt dat de namen ontbreken" in f for f in fouten(stuk(lambda b: b.update(heeft_namen=False)), met_bron=False))
    # Precies op de drempel is niet genoeg. Bij kiesdeler 20 ligt die op 10, en kandidaat 3 heeft er 10.
    op_grens = copy.deepcopy(uitslagen)
    op_grens["GR2022"]["zetels"]["kiesdeler"] = 20.0
    te_ruim = stuk(lambda b: b["voorkeurdrempel"].update(stemmen=10.0))
    gemeld = fouten(te_ruim, met_bron=False, uitslagen_=op_grens)
    assert len(gemeld) == 1 and "kandidaat 3: 'drempel_gehaald' klopt niet met 10 stemmen" in gemeld[0], gemeld
    # Dan kan hij ook niet met voorkeurstemmen gekozen zijn.
    te_ruim["GR2022"]["lijsten"][0]["kandidaten"][2].update(drempel_gehaald=False)
    gemeld = fouten(te_ruim, met_bron=False, uitslagen_=op_grens)
    assert len(gemeld) == 1 and "kandidaat 3 is met voorkeurstemmen gekozen zonder de voorkeurdrempel te halen" in gemeld[0], gemeld
    te_ruim["GR2022"]["lijsten"][0]["kandidaten"][2].update(met_voorkeur=False)
    assert fouten(te_ruim, met_bron=False, uitslagen_=op_grens) == []
    # Een bestand dat geen JSON is, en een bron met een lijst die de uitslag niet kent: een fout, geen crash.
    assert any("geen geldig JSON" in f for f in fouten({"GR2022": None}))
    met_extra = copy.deepcopy(tellingen)
    met_extra["GR2022"]["totaal"]["lijsten"].append({"nr": 3, "stemmen": 0, "kandidaten": [{"nr": 1, "stemmen": 0}]})
    extra = fouten(tellingen_=met_extra)
    assert len(extra) == 1 and "de bron past niet meer op de openbare uitslag" in extra[0], extra
    # Namen, woonplaatsen en wie gekozen is zijn alleen naast de bron te toetsen.
    for wijzig, veld in ((lambda b: kandidaat_een(b).update(naam="K. Anders"), "lijst 1 kandidaat 1: naam"),
                         (lambda b: kandidaat_een(b).update(woonplaats="Proefdorp"), "lijst 1 kandidaat 1: woonplaats"),
                         (lambda b: kandidaat_een(b).update(met_voorkeur=False), "lijst 1 kandidaat 1: met_voorkeur")):
        assert fouten(stuk(wijzig), met_bron=False) == [], "zonder bron is dit niet te zien"
        naast_bron = fouten(stuk(wijzig))
        assert len(naast_bron) == 1 and "wijkt af van wat de bron nu oplevert" in naast_bron[0] and veld in naast_bron[0], naast_bron

    def wissel(b):
        # Evenveel gekozenen, maar de verkeerde: nummer 2 in plaats van nummer 3.
        b["lijsten"][0]["kandidaten"][1].update(gekozen=True)
        b["lijsten"][0]["kandidaten"][2].update(gekozen=False, met_voorkeur=False)
    assert fouten(stuk(wissel), met_bron=False) == []
    assert any("lijst 1 kandidaat 2: gekozen" in f for f in fouten(stuk(wissel)))

    # Manifest en bestanden spreken elkaar tegen.
    zonder_veld = copy.deepcopy(manifest)
    del zonder_veld["verkiezingen"][1]["kandidaten"]
    assert any("dat het manifest niet noemt" in f for f in fouten(manifest_=zonder_veld))
    assert any("dat er niet is" in f for f in fouten(bestanden={}))
    assert fouten(bestanden={}, manifest_=zonder_veld) == [], "een raadsverkiezing zonder kandidaatstemmen is een melding, geen fout"
    op_kamer = copy.deepcopy(manifest)
    op_kamer["verkiezingen"][0]["kandidaten"] = True
    assert any("alleen als true bij een raadsverkiezing" in f for f in fouten(manifest_=op_kamer))
    vreemd = dict(goed, GR2018=goed["GR2022"])
    assert any("GR2018" in f and "hoort bij geen verkiezing" in f for f in fouten(bestanden=vreemd))


def zelftest_openbaar():
    """Een verzonnen data-map: eerst alleen openbare bestanden, dan met een kansenkaart ertussen."""
    with tempfile.TemporaryDirectory() as tijdelijk:
        data = Path(tijdelijk) / "data"
        gemeente = data / "gemeenten" / "voorbeeldstad"
        (gemeente / "kandidaten").mkdir(parents=True)
        for pad in (data / "index.json", data / "landelijk.json", gemeente / "manifest.json", gemeente / "uitslagen.json",
                    gemeente / "wijkprofiel.json", gemeente / "kandidaten" / "GR2022.json"):
            pad.write_text('{"gemeente": "GM9001", "buurten": []}', encoding="utf-8")
        (gemeente / "gebieden.geojson").write_text("{}", encoding="utf-8")

        def fouten():
            rapport = Rapport()
            controleer_openbaar(data, rapport)
            return rapport.fouten

        assert fouten() == [], fouten()
        kansenkaart = '{"gemeente": "GM9001", "partij": {}, "typeringen": {}, "gemeentecijfers": {}, "buurten": []}'
        # De kansenkaart onder haar eigen naam, zoals ze in afgeschermd/ staat.
        kansen = gemeente / "lijst-roos" / "kansen.json"
        kansen.parent.mkdir()
        kansen.write_text(kansenkaart, encoding="utf-8")
        gevonden = fouten()
        assert any("afgeschermde uitvoer" in f for f in gevonden) and any("is een kansenkaart" in f for f in gevonden), gevonden
        kansen.unlink()
        kansen.parent.rmdir()
        # Dezelfde inhoud onder een toegestane naam valt op aan de inhoud.
        (gemeente / "kandidaten" / "GR2018.json").write_text(kansenkaart, encoding="utf-8")
        assert fouten() == ["data/gemeenten/voorbeeldstad/kandidaten/GR2018.json: de inhoud is een kansenkaart en hoort achter de inlog"], fouten()
        (gemeente / "kandidaten" / "GR2018.json").unlink()
        # Een bestand dat de pijplijn niet kent hoort niet in de openbare map, wat er ook in staat.
        (gemeente / "kandidaten" / "TK2021.json").write_text("{}", encoding="utf-8")
        (data / "afgeschermd").mkdir()
        (data / "afgeschermd" / "index.json").write_text("{}", encoding="utf-8")
        gevonden = fouten()
        assert any("TK2021.json: onbekend bestand" in f for f in gevonden), gevonden
        assert any("afgeschermd/index.json: afgeschermde uitvoer" in f for f in gevonden), gevonden


def zelftest_landelijke_optelsom():
    """Een verzonnen landelijk.json: eerst goed, dan met fouten die een bijgewerkt of met de hand veranderd bestand kan hebben."""
    goed = {"toelichting": "verzonnen", "verkiezingen": {
        "TK1": {"soort": "TK", "datum": "2001-01-01", "bron": "totaaltelling", "geldig": 9000, "gemeenten": 2, "partijen": {
            "roos": {"stemmen": 3000, "geldig_waar": 9000, "aandeel": 0.33333, "aandeel_waar": 0.33333}}},
        "GR1": {"soort": "GR", "datum": "2002-01-01", "bron": "gemeenten", "geldig": 4000, "gemeenten": 2, "partijen": {
            "roos": {"stemmen": 300, "gemeenten": 1, "geldig_waar": 1000, "aandeel": 0.075, "aandeel_waar": 0.3},
            "eik": {"stemmen": 1500, "gemeenten": 2, "geldig_waar": 4000, "aandeel": 0.375, "aandeel_waar": 0.375}}},
    }}
    config = [{"id": "TK1", "soort": "TK"}, {"id": "GR1", "soort": "GR"}]
    with tempfile.TemporaryDirectory() as tijdelijk:
        pad = Path(tijdelijk) / "landelijk.json"

        def fouten(inhoud):
            pad.write_text(json.dumps(inhoud), encoding="utf-8")
            rapport = Rapport()
            controleer_landelijke_optelsom(pad, rapport, bekende=config)
            return rapport.fouten

        assert fouten(goed) == [], fouten(goed)
        fout = copy.deepcopy(goed)
        gr = fout["verkiezingen"]["GR1"]
        gr["partijen"]["roos"]["geldig_waar"] = 5000          # meer dan alle geldige stemmen
        # Eik op zich klopt, maar samen met Roos meer dan alle geldige stemmen.
        gr["partijen"]["eik"].update(stemmen=3800, aandeel=0.95, aandeel_waar=0.95)
        gr["bron"] = "schatting"
        fout["verkiezingen"]["XX9"] = dict(goed["verkiezingen"]["TK1"])
        gevonden = fouten(fout)
        assert any("GR1 roos" in f and "geldig waar ze meedeed 5000" in f for f in gevonden), gevonden
        assert any("GR1: de partijen samen hebben 4100 stemmen" in f for f in gevonden), gevonden
        assert any("onbekende bron 'schatting'" in f for f in gevonden), gevonden
        assert any("XX9: geen verkiezing uit config/verkiezingen.json" in f for f in gevonden), gevonden
        fout = copy.deepcopy(goed)
        fout["verkiezingen"]["TK1"]["partijen"]["roos"]["aandeel"] = 0.3
        assert fouten(fout) == ["landelijk.json TK1 roos: aandeel 0.3 is niet 3000 / 9000"], fouten(fout)
        # Een andere soort dan in de config: fout.
        fout = copy.deepcopy(goed)
        fout["verkiezingen"]["GR1"]["soort"] = "PS"
        assert fouten(fout) == ["landelijk.json GR1: soort 'PS', in config/verkiezingen.json 'GR'"], fouten(fout)
        # Een verkiezing uit de config die (nog) niet is opgeteld: een melding, geen fout.
        pad.write_text(json.dumps(goed), encoding="utf-8")
        rapport = Rapport()
        controleer_landelijke_optelsom(pad, rapport, bekende=[*config, {"id": "EP1", "soort": "EP"}])
        assert rapport.fouten == [], rapport.fouten
        assert rapport.meldingen == ["landelijk.json: EP1 ontbreekt; geen landelijke cijfers voor die verkiezing (draai landelijk.py)"], \
            rapport.meldingen
        rapport = Rapport()
        controleer_landelijke_optelsom(pad, rapport, bekende=config)
        assert rapport.meldingen == [], rapport.meldingen
        # Zonder bestand: een melding, geen fout. kansen.py rekent dan zonder landelijke beweging.
        pad.unlink()
        rapport = Rapport()
        controleer_landelijke_optelsom(pad, rapport, bekende=[])
        assert rapport.fouten == [] and any("ontbreekt" in m for m in rapport.meldingen)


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
