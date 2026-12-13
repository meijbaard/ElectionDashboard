#!/usr/bin/env python3
"""Bouwt de openbare data van het dashboard uit de Kiesraad-bestanden.

Per gemeente uit config/gemeenten.json:

    data/gemeenten/<slug>/manifest.json     partijen, buurten, verkiezingen, dekking
    data/gemeenten/<slug>/uitslagen.json    per verkiezing: totalen, lijsten, stembureaus
    data/gemeenten/<slug>/gebieden.geojson  buurt- en wijkgrenzen (gebieden.py)
    data/gemeenten/<slug>/wijkprofiel.json  CBS-kerncijfers (wijkprofiel.py)
    data/gemeenten/<slug>/kandidaten/<verkiezing>.json
                                            per raadsverkiezing: stemmen per kandidaat
                                            per stembureau (voorkeur.py)

en voor het geheel data/index.json, verkiezingen.json, partijen.json,
bronnen.json en begrippen.json.

Niets hierin is gemeente-specifiek. Wat de pijplijn niet zelf kan weten
(de kleur van een lokale partij, een stembureau dat eigenlijk op een station
staat, lokale partijen die hebben aangekondigd samen te gaan) komt uit
config/gemeenten/<slug>.json; wat ze niet kan oplossen komt in het
dekkingsrapport in plaats van stilzwijgend weg te vallen.

De uitvoer bevat geen tijdstempel: dezelfde bronbestanden geven byte voor
byte dezelfde data, zodat een verschil in git altijd een verschil in de
cijfers is.

Gebruik:
    python3 pijplijn/ophalen.py     # eenmalig, en na elke nieuwe verkiezing
    python3 pijplijn/bouwen.py
    python3 pijplijn/bouwen.py --zonder-netwerk   # alleen uit cache en opzoeklijst
    python3 pijplijn/bouwen.py --zelftest
"""

import sys

import bron
import gebieden as gebiedenmodule
import stembureaus as sb
import voorkeur
import wijkprofiel
import zetels as zetelmodule
from gemeen import CONFIG, DATA, gemeenten, lees_json, schrijf_json, verkiezingen
from partijen import RESERVEKLEUREN, STANDAARDKLEUR, Register, afkorting, kaal, slug, zonder_haakjes

SOORTNAMEN = {"TK": "Tweede Kamer", "GR": "Gemeenteraad", "PS": "Provinciale Staten", "EP": "Europees Parlement"}


def naam_verkiezing(verkiezing):
    return f"{SOORTNAMEN.get(verkiezing['soort'], verkiezing['soort'])} {verkiezing['datum'][:4]}"


# --- kiesgerechtigden ------------------------------------------------------

def kiesgerechtigden(totaal, bureaus):
    """Het aantal kiesgerechtigden van de gemeente, met herstel van een bekende bronfout.

    Geeft (aantal of None, aantekening of None).
    """
    waarde = totaal.get("kiesgerechtigden")
    uitgebracht = (totaal.get("geldig") or 0) + totaal.get("blanco", 0) + totaal.get("ongeldig", 0)
    per_bureau = [b.get("kiesgerechtigden") for b in bureaus]
    # Sommige gemeenten vullen bij elk stembureau het gemeentetotaal in; het
    # bestand telt die dan op (Woudenberg GR 2022: 8 x 10.578 = 84.624).
    if (waarde and len(per_bureau) >= 2 and per_bureau[0] and len(set(per_bureau)) == 1
            and waarde == len(per_bureau) * per_bureau[0] and per_bureau[0] >= uitgebracht):
        return per_bureau[0], {
            "soort": "bronfout_hersteld",
            "tekst": f"In het bestand van de Kiesraad staat {waarde:,} kiesgerechtigden: elk van de "
                     f"{len(per_bureau)} stembureaus draagt het gemeentetotaal van {per_bureau[0]:,}. "
                     f"Het dashboard rekent met {per_bureau[0]:,}.".replace(",", "."),
        }
    if not waarde:
        return None, {"soort": "ontbreekt", "tekst": "Het aantal kiesgerechtigden ontbreekt in het bestand van de "
                                                     "Kiesraad; de opkomst is niet te berekenen."}
    if uitgebracht > waarde:
        return None, {"soort": "onbruikbaar", "tekst": f"Het bestand van de Kiesraad vermeldt {waarde} kiesgerechtigden "
                                                       f"bij {uitgebracht} uitgebrachte stemmen; de opkomst is niet te berekenen."}
    return waarde, None


# --- partijen --------------------------------------------------------------

class Partijtoewijzing:
    """Koppelt de lijstnamen van één gemeente aan partijen, over alle verkiezingen heen."""

    def __init__(self, register, gemeentenaam, instellingen=None):
        self.register = register
        self.gemeentenaam = gemeentenaam
        self.instellingen = (instellingen or {}).get("partijen", {})
        self.samenvoegingen = (instellingen or {}).get("samenvoegingen", [])
        self._lokaal = {}    # groepssleutel → {'namen': [(datum, naam)], 'in_gr': bool}
        self._gezien = []    # (datum, verkiezing_id, soort, nr, naam, sleutel)

    def _landelijk(self, naam):
        gevonden = self.register.herken(naam)
        if gevonden:
            return gevonden
        # 'CDA Baarn' of 'VVD Woudenberg': de plaatsnaam hoort niet bij de partij.
        zonder_plaats = " ".join(w for w in (naam or "").split() if kaal(w) != kaal(self.gemeentenaam))
        if zonder_plaats and zonder_plaats != naam:
            return self.register.herken(zonder_plaats)
        return None

    def registreer(self, verkiezing, nr, naam):
        landelijk = self._landelijk(naam)
        if landelijk:
            sleutel = ("landelijk", landelijk)
        elif not (naam or "").strip():
            # Een lijst zonder naam ('blanco lijst') bestaat alleen in die ene verkiezing.
            sleutel = ("naamloos", f"lijst-{nr}-{verkiezing['id'].lower()}")
        else:
            groep = kaal(zonder_haakjes(naam)) or kaal(naam)
            sleutel = ("lokaal", groep)
            gegevens = self._lokaal.setdefault(groep, {"namen": [], "in_gr": False})
            gegevens["namen"].append((verkiezing["datum"], naam))
            gegevens["in_gr"] = gegevens["in_gr"] or verkiezing["soort"] == "GR"
        self._gezien.append((verkiezing["datum"], verkiezing["id"], verkiezing["soort"], nr, naam, sleutel))
        return sleutel

    def _beschrijf_lokaal(self, groep):
        gegevens = self._lokaal[groep]
        namen = [naam for _, naam in sorted(gegevens["namen"])]
        laatste = namen[-1]
        kort_gevonden = next((afkorting(n) for n in reversed(namen) if afkorting(n)), None)
        zonder = zonder_haakjes(laatste) or laatste
        naam, kort = zonder, kort_gevonden or zonder
        binnen = laatste[laatste.find("(") + 1:laatste.rfind(")")].strip() if "(" in laatste and ")" in laatste else ""
        if len(zonder) <= 5 and len(binnen) > len(zonder):
            # 'LTS (Lijst Tinus Snyders)': de afkorting staat vooraan, de naam tussen haakjes.
            naam, kort = binnen, zonder
        return {
            "id": slug(zonder) or groep,
            "naam": naam,
            "kort": kort,
            "soort": "lokaal" if gegevens["in_gr"] else "overig",
            "schrijfwijzen": sorted(set(namen)),
        }

    def afronden(self):
        """Geeft (partijen in vaste volgorde, {sleutel: partij-id})."""
        ids, partijen = {}, {}
        eerste_keer = {}
        for datum, verkiezing_id, _, nr, _, sleutel in sorted(self._gezien, key=lambda g: (g[0], g[3])):
            eerste_keer.setdefault(sleutel, (datum, nr))
        reserve = iter(RESERVEKLEUREN * 20)
        for sleutel in sorted(eerste_keer, key=lambda s: eerste_keer[s]):
            soort, waarde = sleutel
            if soort == "landelijk":
                bron_ = self.register.partijen[waarde]
                partij = {"id": waarde, "naam": bron_["naam"], "kort": bron_.get("kort", bron_["naam"]),
                          "kleur": bron_.get("kleur", STANDAARDKLEUR), "soort": "landelijk"}
                if bron_.get("onderdelen"):
                    partij["onderdelen"] = list(bron_["onderdelen"])
                # Alleen als het er staat: de schil en de api lezen het veld als 'is waar'.
                # Staat het in het register bij een partij zonder onderdelen, dan gaat het
                # toch mee en keurt controleren.py het manifest af.
                if bron_.get("vooruitblik"):
                    partij["vooruitblik"] = True
            elif soort == "naamloos":
                nr = waarde.split("-")[1]
                partij = {"id": waarde, "naam": f"Lijst {nr} (blanco lijst)", "kort": f"Lijst {nr}",
                          "kleur": STANDAARDKLEUR, "soort": "overig"}
            else:
                partij = self._beschrijf_lokaal(waarde)
                if partij["id"] in partijen or partij["id"] in self.register.partijen:
                    partij["id"] = f"{partij['id']}-lokaal"
                instelling = self.instellingen.get(partij["id"], {})
                if partij["soort"] == "lokaal":
                    partij["kleur"] = instelling.get("kleur") or next(reserve)
                else:
                    partij["kleur"] = instelling.get("kleur") or STANDAARDKLEUR
                for veld in ("naam", "kort"):
                    if instelling.get(veld):
                        partij[veld] = instelling[veld]
            ids[sleutel] = partij["id"]
            partijen[partij["id"]] = partij
        # Bij welke verkiezingen elke partij onder haar eigen naam op het stembiljet stond.
        eigen_lijst = {}
        for _, verkiezing_id, _, _, _, sleutel in self._gezien:
            eigen_lijst.setdefault(ids[sleutel], set()).add(verkiezing_id)
        for samenvoeging in self.samenvoegingen:
            self._voeg_samen(samenvoeging, partijen, eigen_lijst)
        volgorde = [p for p in self.register.volgorde if p in partijen]
        volgorde += [p for p in partijen if p not in volgorde]
        return [partijen[p] for p in volgorde], ids


    def _voeg_samen(self, samenvoeging, partijen, eigen_lijst):
        """Een aangekondigde samenvoeging van partijen in deze gemeente ('samenvoegingen' in de config).

        Landelijke samenvoegingen staan in het register; dit is voor lokale
        partijen, die het register niet kent. De combinatie wordt een partij
        met onderdelen en 'vooruitblik', net als een landelijke. Doet ze
        inmiddels onder haar eigen naam mee, dan bestaat de partij al en
        krijgt die de onderdelen erbij, zodat de reeks door de jaren doorloopt.

        Dat mag alleen als die partij ook echt de samenvoeging is. Wie aan een
        onderdeel gekoppeld is mag de kansenkaart van de combinatie zien: een
        samenvoeging met het kenmerk van een partij die er niets mee te maken
        heeft, opent de kaart van die partij voor de leden van de onderdelen.
        Het kenmerk: een samengevoegde partij doet niet naast haar eigen
        onderdelen mee. Had de partij bij enige verkiezing een eigen lijst
        terwijl een onderdeel daar ook een eigen lijst had ('eigen_lijst':
        partij → verkiezingen), dan is ze een andere partij en stopt de bouw.

        Een fout in de config stopt de bouw: een samenvoeging die stilzwijgend
        wegvalt zou pas opvallen als de kaart er niet blijkt te zijn.
        """
        waar = f"{self.gemeentenaam}: samenvoeging '{samenvoeging.get('id')}'"
        id_, naam = samenvoeging.get("id"), samenvoeging.get("naam")
        if not id_ or id_ != slug(id_) or not naam:
            raise ValueError(f"{waar}: 'id' (kleine letters, cijfers en streepjes) en 'naam' zijn verplicht")
        if id_ in self.register.partijen:
            # Ook een landelijke combinatie: of die samengaat staat in het register, voor alle gemeenten gelijk.
            raise ValueError(f"{waar}: dit kenmerk is van een landelijke partij; die staat in config/partijen.json")
        onderdelen = []
        for onderdeel in samenvoeging.get("onderdelen", []):
            if onderdeel not in partijen or onderdeel == id_:
                raise ValueError(f"{waar}: onderdeel '{onderdeel}' is geen partij in deze gemeente")
            # Een onderdeel dat zelf een combinatie is telt als haar delen, net als in het register.
            for deel in partijen[onderdeel].get("onderdelen", [onderdeel]):
                if deel not in onderdelen:
                    onderdelen.append(deel)
        if len(onderdelen) < 2:
            raise ValueError(f"{waar}: een samenvoeging heeft ten minste twee onderdelen")
        dubbel = next((p["id"] for p in partijen.values()
                       if p["id"] != id_ and set(p.get("onderdelen", [])) == set(onderdelen)), None)
        if dubbel:
            raise ValueError(f"{waar}: deze partijen vormen samen al '{dubbel}'")
        partij = partijen.get(id_)
        if partij is None:
            partij = partijen[id_] = {
                "id": id_, "naam": naam, "kort": naam,
                # Geen eigen kleur opgegeven: die van het eerste onderdeel, zoals bij een combinatie uit het register.
                "kleur": partijen[onderdelen[0]]["kleur"],
                "soort": "landelijk" if all(partijen[o]["soort"] == "landelijk" for o in onderdelen) else "lokaal",
            }
        elif partij.get("onderdelen") and set(partij["onderdelen"]) != set(onderdelen):
            raise ValueError(f"{waar}: de partij bestaat al met andere onderdelen ({', '.join(partij['onderdelen'])})")
        else:
            # Zowel de onderdelen zoals ze in de config staan als hun delen: ook een combinatie
            # die als onderdeel genoemd is, kan niet naast de samenvoeging hebben meegedaan.
            for onderdeel in [*samenvoeging["onderdelen"], *onderdelen]:
                naast = sorted(eigen_lijst.get(id_, set()) & eigen_lijst.get(onderdeel, set()))
                if naast:
                    raise ValueError(
                        f"{waar}: '{id_}' is al een partij en had bij {', '.join(naast)} een eigen lijst naast die van "
                        f"onderdeel '{onderdeel}'; een samengevoegde partij doet niet naast haar eigen onderdelen mee")
        partij["naam"] = naam
        for veld in ("kort", "kleur"):
            if samenvoeging.get(veld):
                partij[veld] = samenvoeging[veld]
        partij["onderdelen"] = onderdelen
        partij["vooruitblik"] = True


def verwante_lijsten(partijen, uitslagen):
    """Zoekt per partij per verkiezing de lijsten die bij haar horen.

    Zo blijft een reeks door de jaren kloppen als partijen samengaan of weer
    uit elkaar gaan:
      'eigen'       de partij deed zelf mee;
      'onderdelen'  de partij is een gezamenlijke lijst, haar partijen deden apart mee;
      'gezamenlijk' de partij deed mee op een gezamenlijke lijst met anderen.
    Vult partij['lijsten'] = {verkiezing: {'nrs': [...], 'via': ...}}.
    """
    delen = {p["id"]: frozenset(p.get("onderdelen") or [p["id"]]) for p in partijen}
    for partij in partijen:
        eigen = delen[partij["id"]]
        partij["lijsten"] = {}
        for verkiezing_id, uitslag in uitslagen.items():
            exact = [l["nr"] for l in uitslag["lijsten"] if l["partij"] == partij["id"]]
            if exact:
                partij["lijsten"][verkiezing_id] = {"nrs": exact}
                continue
            kleiner = [l for l in uitslag["lijsten"] if delen[l["partij"]] < eigen]
            if kleiner:
                gedekt = frozenset().union(*(delen[l["partij"]] for l in kleiner))
                ingang = {"nrs": [l["nr"] for l in kleiner], "via": "onderdelen"}
                if gedekt != eigen:
                    # Niet elk onderdeel deed mee (bv. alleen de ChristenUnie, niet de SGP).
                    ingang["ontbreekt"] = sorted(eigen - gedekt)
                partij["lijsten"][verkiezing_id] = ingang
                continue
            groter = [l["nr"] for l in uitslag["lijsten"] if delen[l["partij"]] > eigen]
            if groter:
                partij["lijsten"][verkiezing_id] = {"nrs": groter, "via": "gezamenlijk"}


# --- stembureaus -----------------------------------------------------------

def _pas_regels_toe(bureau, verkiezing_id, regels):
    """Uitzonderingen uit config/gemeenten/<slug>.json ('stembureaus')."""
    for regel in regels:
        if regel.get("postcode") and regel["postcode"] != bureau.get("postcode"):
            continue
        if regel.get("naam") and kaal(regel["naam"]) not in kaal(bureau["naam"]):
            continue
        if regel.get("verkiezing") and regel["verkiezing"] != verkiezing_id:
            continue
        for veld in ("soort", "buurt", "punt", "postcode"):
            if veld in regel.get("wordt", {}):
                bureau[veld] = regel["wordt"][veld]
                bureau.setdefault("handmatig", []).append(veld)


def verwerk_stembureaus(tellingen, kaart, postcodes, regels):
    """Geeft per verkiezing de stembureaus met naam, soort, postcode, punt, buurt en wijk.

    tellingen: [(verkiezing, telling)] op datum. De stemmen komen er later bij;
    hier gaat het om wie en waar.
    """
    per_verkiezing = []
    for verkiezing, telling in tellingen:
        bureaus = []
        for ruw in telling["stembureaus"]:
            if sb.is_leeg(ruw):
                continue
            bureau = sb.ontleed(ruw["naam_ruw"])
            bureau["ruw"] = ruw
            bureaus.append(bureau)
        per_verkiezing.append((verkiezing, bureaus))
    sb.vul_postcodes_aan([(v["datum"], bureaus) for v, bureaus in per_verkiezing])

    wijk_van = {b["code"]: b["wijk"] for b in kaart["buurten"]}
    for verkiezing, bureaus in per_verkiezing:
        for volgnummer, bureau in enumerate(bureaus, start=1):
            bureau["id"] = f"sb{volgnummer:02d}"
            _pas_regels_toe(bureau, verkiezing["id"], regels)
            if "punt" not in bureau:
                gevonden = postcodes.zoek(bureau["postcode"]) if bureau.get("postcode") else None
                bureau["punt"] = gevonden["punt"] if gevonden else None
            if "buurt" not in bureau:
                buurt = gebiedenmodule.buurt_van(bureau["punt"], kaart) if bureau["punt"] else None
                bureau["buurt"] = buurt["code"] if buurt else None
            bureau["wijk"] = wijk_van.get(bureau["buurt"])
    return per_verkiezing


def reken_buurten_toe(bureaus, kaart):
    """Koppelt elke buurt zonder eigen stembureau aan de buurt van het dichtstbijzijnde.

    Ruim de helft van de buurten heeft geen stembureau; de bewoners stemmen
    elders, vermoedelijk meestal dichtbij. Dat is een aanname, geen gegeven:
    de schil toont zo'n buurt als 'stemt vermoedelijk in ...' en telt de
    stemmen niet dubbel.
    Geeft {buurt zonder stembureau: buurt met stembureau}.
    """
    gewoon = [b for b in bureaus if b["soort"] in sb.TELT_MEE_IN_BUURT and b["buurt"] and b["punt"]]
    eigen = {b["buurt"] for b in gewoon}
    toegerekend = {}
    for buurt in kaart["buurten"]:
        if buurt["code"] in eigen or not gewoon or not buurt["midden"]:
            continue
        dichtstbij = min(gewoon, key=lambda b: (gebiedenmodule.afstand_meter(buurt["midden"], b["punt"]), b["id"]))
        toegerekend[buurt["code"]] = dichtstbij["buurt"]
    return toegerekend


# --- zetels ----------------------------------------------------------------

def zetelblok(verkiezing_id, telling):
    """Officiële zetels van een raadsverkiezing, en of de berekening erop uitkomt."""
    raad = bron.raad(verkiezing_id, telling)
    if not raad["zetels"]:
        return None, raad["aantekeningen"]
    lijsten = telling["totaal"]["lijsten"]
    nrs = [l["nr"] for l in lijsten]
    stemmen = [l["stemmen"] for l in lijsten]
    plafond = [raad["kandidaten"][nr] for nr in nrs]
    combinaties = [[nrs.index(nr) for nr in groep if nr in nrs] for groep in raad["combinaties"]]
    berekend = zetelmodule.verdeel(stemmen, raad["zetels"], None, plafond, combinaties)
    officieel = [len(raad["gekozen"].get(nr, [])) for nr in nrs] if raad["heeft_resultaat"] else None
    blok = {
        "aantal": raad["zetels"],
        "stelsel": berekend["stelsel"],
        "kiesdeler": round(berekend["kiesdeler"], 3),
        "officieel": officieel is not None,
        "per_lijst": officieel if officieel is not None else berekend["zetels"],
        "kandidaten": plafond,
    }
    aantekeningen = list(raad["aantekeningen"])
    if berekend["combinaties"]:
        blok["combinaties"] = [[nrs[i] for i in groep] for groep in berekend["combinaties"]]
        namen = [" + ".join(lijsten[i]["naam"] for i in groep) for groep in berekend["combinaties"]]
        aantekeningen.append({
            "soort": "lijstencombinatie",
            "tekst": "Bij deze verkiezing golden lijstencombinaties (" + "; ".join(namen) + "). "
                     "Verbonden lijsten telden bij het verdelen van de restzetels als één lijst.",
        })
    if berekend["uitgeput"]:
        blok["uitgeput"] = [nrs[i] for i in berekend["uitgeput"]]
    if officieel is None:
        aantekeningen.append({"soort": "geen_resultaat", "tekst": "De Kiesraad heeft voor deze verkiezing geen "
                              "resultaatbestand gepubliceerd; de zetels zijn berekend."})
    elif berekend["zetels"] != officieel:
        blok["berekend"] = berekend["zetels"]
        blok["afwijking"] = "loting" if berekend["loting"] else "onverklaard"
        aantekeningen.append({
            "soort": "afwijking_" + blok["afwijking"],
            "tekst": ("Twee lijsten hadden evenveel recht op de laatste zetel; het lot heeft beslist. "
                      "De berekening kan die uitkomst niet voorspellen.") if berekend["loting"] else
                     "De berekende zetelverdeling wijkt af van de officiële uitslag; de oorzaak is niet bekend. "
                     "Het dashboard toont de officiële uitslag.",
        })
    return blok, aantekeningen


# --- per gemeente ----------------------------------------------------------

def bouw_gemeente(gemeente, register, postcodes, alle_verkiezingen, vers=False):
    instellingen_pad = CONFIG / "gemeenten" / f"{gemeente['slug']}.json"
    instellingen = lees_json(instellingen_pad) if instellingen_pad.exists() else {}
    kaart = gebiedenmodule.bouw(gemeente, vers=vers)

    tellingen, ontbreekt = [], []
    for verkiezing in sorted(alle_verkiezingen, key=lambda v: v["datum"]):
        telling = bron.telling(verkiezing["id"], gemeente["code"])
        if telling is None:
            ontbreekt.append(verkiezing["id"])
        else:
            tellingen.append((verkiezing, telling))

    toewijzing = Partijtoewijzing(register, gemeente["naam"], instellingen)
    sleutels = {}
    for verkiezing, telling in tellingen:
        for lijst in telling["totaal"]["lijsten"]:
            sleutels[(verkiezing["id"], lijst["nr"])] = toewijzing.registreer(verkiezing, lijst["nr"], lijst["naam"])
    partijen, ids = toewijzing.afronden()

    bureaus_per_verkiezing = dict(
        (verkiezing["id"], bureaus)
        for verkiezing, bureaus in verwerk_stembureaus(tellingen, kaart, postcodes, instellingen.get("stembureaus", [])))

    uitslagen, overzicht = {}, []
    for verkiezing, telling in tellingen:
        totaal = telling["totaal"]
        aantekeningen = []
        aantal_kiesgerechtigden, opmerking = kiesgerechtigden(totaal, telling["stembureaus"])
        if opmerking:
            aantekeningen.append(opmerking)
        lijsten = []
        for lijst in totaal["lijsten"]:
            partij_id = ids[sleutels[(verkiezing["id"], lijst["nr"])]]
            naam = lijst["naam"] or next(p["naam"] for p in partijen if p["id"] == partij_id)
            lijsten.append({"nr": lijst["nr"], "naam": naam, "partij": partij_id, "stemmen": lijst["stemmen"]})
        nrs = [l["nr"] for l in lijsten]

        bureaus = []
        for bureau in bureaus_per_verkiezing[verkiezing["id"]]:
            ruw = bureau["ruw"]
            per_nr = {l["nr"]: l["stemmen"] for l in ruw["lijsten"]}
            ingang = {
                "id": bureau["id"], "naam": bureau["naam"], "soort": bureau["soort"],
                "postcode": bureau.get("postcode"), "punt": bureau["punt"],
                "buurt": bureau["buurt"], "wijk": bureau["wijk"],
                "geldig": ruw["geldig"] if ruw["geldig"] is not None else sum(per_nr.values()),
                "blanco": ruw["blanco"], "ongeldig": ruw["ongeldig"],
                "stemmen": [per_nr.get(nr, 0) for nr in nrs],
            }
            if bureau.get("postcode_afgeleid"):
                ingang["postcode_afgeleid"] = True
            bureaus.append(ingang)

        uitslag = {
            "kiesgerechtigden": aantal_kiesgerechtigden,
            "geldig": totaal["geldig"] if totaal["geldig"] is not None else sum(l["stemmen"] for l in lijsten),
            "blanco": totaal["blanco"],
            "ongeldig": totaal["ongeldig"],
            "lijsten": lijsten,
            "stembureaus": bureaus,
        }
        toegerekend = reken_buurten_toe(bureaus, kaart)
        if toegerekend:
            uitslag["buurt_stemt_in"] = toegerekend
        volmachten = totaal["overig"].get("geldige volmachtbewijzen")
        if volmachten is not None:
            uitslag["volmachten"] = volmachten
        if verkiezing["soort"] == "GR":
            blok, opmerkingen = zetelblok(verkiezing["id"], telling)
            aantekeningen.extend(opmerkingen)
            if blok:
                for lijst, aantal, kandidaten in zip(lijsten, blok.pop("per_lijst"), blok.pop("kandidaten")):
                    lijst["zetels"] = aantal
                    lijst["kandidaten"] = kandidaten
                if "berekend" in blok:
                    blok["berekend"] = dict(zip((str(nr) for nr in nrs), blok["berekend"]))
                uitslag["zetels"] = blok
        if aantekeningen:
            uitslag["aantekeningen"] = aantekeningen
        uitslagen[verkiezing["id"]] = uitslag

        regel = {"id": verkiezing["id"], "soort": verkiezing["soort"], "datum": verkiezing["datum"],
                 "naam": naam_verkiezing(verkiezing), "stembureaus": len(bureaus)}
        if "zetels" in uitslag:
            regel["zetels"] = uitslag["zetels"]["aantal"]
            regel["stelsel"] = uitslag["zetels"]["stelsel"]
        overzicht.append(regel)

    verwante_lijsten(partijen, uitslagen)
    dekking = dekkingsrapport(gemeente, kaart, uitslagen, ontbreekt)
    # Eerst samenstellen, dan pas schrijven: past een telling niet op de uitslag,
    # dan stopt de bouw voordat manifest en uitslagen zijn bijgewerkt.
    kandidaten = voorkeur.bestanden_van_gemeente(gemeente, tellingen, partijen, uitslagen)
    voorkeur.markeer(overzicht, kandidaten)

    codes = [g["code"] for g in kaart["wijken"]] + [g["code"] for g in kaart["buurten"]]
    profiel = wijkprofiel.bouw(gemeente, codes, vers=vers)

    manifest = {
        "code": gemeente["code"], "slug": gemeente["slug"], "naam": gemeente["naam"],
        "gebiedsjaar": kaart["jaar"],
        "inwoners": profiel["gebieden"].get(gemeente["code"], {}).get("inwoners"),
        "verkiezingen": overzicht,
        "partijen": partijen,
        "wijken": [{"code": w["code"], "naam": w["naam"]} for w in kaart["wijken"]],
        "buurten": [{"code": b["code"], "naam": b["naam"], "wijk": b["wijk"], "midden": b["midden"]}
                    for b in kaart["buurten"]],
        "soorten_stembureau": sb.TOELICHTING_SOORT,
        "telt_mee_in_buurt": sorted(sb.TELT_MEE_IN_BUURT),
        "dekking": dekking,
    }
    map_ = DATA / "gemeenten" / gemeente["slug"]
    schrijf_json(map_ / "manifest.json", manifest)
    schrijf_json(map_ / "uitslagen.json", {"gemeente": gemeente["code"], "verkiezingen": uitslagen}, compact=True)
    # Ruimt ook op: een verkiezing zonder telling staat in het dekkingsrapport en
    # mag geen kandidaatbestand van een eerdere bouw laten liggen.
    voorkeur.schrijf(map_, kandidaten)
    return manifest


def dekkingsrapport(gemeente, kaart, uitslagen, ontbreekt):
    """Wat de pijplijn niet (helemaal) kon thuisbrengen, per gemeente."""
    zonder_plek, afgeleid, locaties = [], [], {}
    for verkiezing_id, uitslag in uitslagen.items():
        for bureau in uitslag["stembureaus"]:
            if bureau["buurt"] is None:
                zonder_plek.append({"verkiezing": verkiezing_id, "stembureau": bureau["naam"],
                                    "postcode": bureau["postcode"],
                                    "reden": "geen postcode" if not bureau["postcode"] else
                                             "postcode onbekend" if not bureau["punt"] else "ligt buiten de buurtgrenzen"})
            if bureau.get("postcode_afgeleid"):
                afgeleid.append({"verkiezing": verkiezing_id, "stembureau": bureau["naam"], "postcode": bureau["postcode"]})
            if bureau["postcode"]:
                locatie = locaties.setdefault(bureau["postcode"], {
                    "postcode": bureau["postcode"], "punt": bureau["punt"], "buurt": bureau["buurt"],
                    "namen": [], "verkiezingen": []})
                if bureau["naam"] not in locatie["namen"]:
                    locatie["namen"].append(bureau["naam"])
                locatie["verkiezingen"].append(verkiezing_id)
    laatste = list(uitslagen)[-1] if uitslagen else None
    met_bureau = {b["buurt"] for b in uitslagen[laatste]["stembureaus"]
                  if b["buurt"] and b["soort"] in sb.TELT_MEE_IN_BUURT} if laatste else set()
    return {
        "verkiezingen_zonder_telling": ontbreekt,
        "stembureaus_zonder_buurt": zonder_plek,
        "postcode_uit_ander_jaar": afgeleid,
        "buurten_zonder_stembureau": {
            "verkiezing": laatste,
            "buurten": [b["code"] for b in kaart["buurten"] if b["code"] not in met_bureau],
        },
        "locaties": [locaties[p] for p in sorted(locaties)],
    }


def bouw(online=True, vers=False):
    register = Register()
    postcodes = sb.Postcodes(online=online)
    alle_verkiezingen = verkiezingen()
    overzicht = []
    for gemeente in gemeenten():
        manifest = bouw_gemeente(gemeente, register, postcodes, alle_verkiezingen, vers=vers)
        postcodes.bewaar()
        raadsverkiezingen = [v for v in manifest["verkiezingen"] if v["soort"] == "GR"]
        overzicht.append({
            "code": manifest["code"], "slug": manifest["slug"], "naam": manifest["naam"],
            "inwoners": manifest["inwoners"],
            "zetels": raadsverkiezingen[-1].get("zetels") if raadsverkiezingen else None,
            "verkiezingen": [v["id"] for v in manifest["verkiezingen"]],
        })
        dekking = manifest["dekking"]
        zonder_kandidaten = [v["id"] for v in raadsverkiezingen if not v.get("kandidaten")]
        print(f"{manifest['naam']}: {len(manifest['verkiezingen'])} verkiezingen, {len(manifest['partijen'])} partijen, "
              f"{len(dekking['locaties'])} stembureaulocaties; zonder buurt: {len(dekking['stembureaus_zonder_buurt'])}, "
              f"postcode uit ander jaar: {len(dekking['postcode_uit_ander_jaar'])}, "
              f"zonder telling: {dekking['verkiezingen_zonder_telling'] or 'geen'}; "
              f"kandidaten per stembureau: {len(raadsverkiezingen) - len(zonder_kandidaten)} raadsverkiezingen, "
              f"zonder stemmen per kandidaat: {zonder_kandidaten or 'geen'}")
    schrijf_json(DATA / "index.json", {"gemeenten": sorted(overzicht, key=lambda g: g["naam"])})
    schrijf_json(DATA / "verkiezingen.json", {"verkiezingen": [
        {"id": v["id"], "soort": v["soort"], "datum": v["datum"], "naam": naam_verkiezing(v),
         "bron": {"id": "kiesraad", "dataset": f"https://data.overheid.nl/dataset/{v['dataset']}"}}
        for v in sorted(alle_verkiezingen, key=lambda v: v["datum"])]})
    schrijf_json(DATA / "partijen.json", {"partijen": [
        {k: p[k] for k in ("id", "naam", "kort", "kleur", "onderdelen", "vooruitblik") if k in p}
        for p in (register.partijen[i] for i in register.volgorde)]})
    for naam in ("bronnen.json", "begrippen.json"):
        schrijf_json(DATA / naam, lees_json(CONFIG / naam))


def zelftest():
    # Kiesgerechtigden: de bronfout van Woudenberg 2022 in het klein.
    totaal = {"kiesgerechtigden": 3000, "geldig": 600, "blanco": 5, "ongeldig": 5}
    aantal, opmerking = kiesgerechtigden(totaal, [{"kiesgerechtigden": 1000}] * 3)
    assert aantal == 1000 and opmerking["soort"] == "bronfout_hersteld", (aantal, opmerking)
    # Toevallig even grote stembureaus die samen wél het totaal zijn, blijven ongemoeid
    # zodra het getal per stembureau kleiner is dan het aantal uitgebrachte stemmen.
    aantal, opmerking = kiesgerechtigden({"kiesgerechtigden": 1000, "geldig": 700, "blanco": 0, "ongeldig": 0},
                                         [{"kiesgerechtigden": 500}] * 2)
    assert aantal == 1000 and opmerking is None
    assert kiesgerechtigden({"kiesgerechtigden": 0, "geldig": 5, "blanco": 0, "ongeldig": 0}, [])[0] is None
    assert kiesgerechtigden({"kiesgerechtigden": 4, "geldig": 5, "blanco": 0, "ongeldig": 0}, [])[1]["soort"] == "onbruikbaar"

    # Partijen: landelijk, lokaal met wisselende schrijfwijze, plaatsnaam erachter.
    toewijzing = Partijtoewijzing(Register(), "Lindehoeve", {"partijen": {"lindehoeve-lokaal": {"kleur": "#123456"}}})
    gr18 = {"id": "GR2018", "soort": "GR", "datum": "2018-03-21"}
    gr22 = {"id": "GR2022", "soort": "GR", "datum": "2022-03-16"}
    tk21 = {"id": "TK2021", "soort": "TK", "datum": "2021-03-17"}
    a = toewijzing.registreer(gr18, 1, "Lindehoeve Lokaal (LL)")
    b = toewijzing.registreer(gr22, 1, "Lindehoeve Lokaal")
    c = toewijzing.registreer(gr18, 2, "L H P (Lindehoevense Partij)")
    d = toewijzing.registreer(gr22, 2, "LHP (Lindehoevense Partij)")
    e = toewijzing.registreer(gr22, 3, "CDA Lindehoeve")
    f = toewijzing.registreer(tk21, 9, "Partij van Ergens")
    g = toewijzing.registreer(gr18, 4, "ChristenUnie-SGP")
    h = toewijzing.registreer(gr22, 4, "ChristenUnie")
    partijen, ids = toewijzing.afronden()
    op_id = {p["id"]: p for p in partijen}
    assert a == b and c == d
    assert ids[a] == "lindehoeve-lokaal" and op_id["lindehoeve-lokaal"]["kort"] == "LL"
    assert op_id["lindehoeve-lokaal"]["kleur"] == "#123456" and op_id["lindehoeve-lokaal"]["soort"] == "lokaal"
    assert ids[c] == "lhp" and op_id["lhp"]["naam"] == "Lindehoevense Partij" and op_id["lhp"]["kort"] == "LHP"
    assert ids[e] == "cda"
    assert op_id[ids[f]]["soort"] == "overig" and op_id[ids[f]]["kleur"] == STANDAARDKLEUR

    # Verwante lijsten: gezamenlijke lijst in 2018, alleen de ChristenUnie in 2022.
    uitslagen = {
        "GR2018": {"lijsten": [{"nr": 4, "partij": ids[g]}, {"nr": 1, "partij": ids[a]}]},
        "GR2022": {"lijsten": [{"nr": 4, "partij": ids[h]}, {"nr": 1, "partij": ids[a]}]},
    }
    verwante_lijsten(partijen, uitslagen)
    assert op_id["christenunie"]["lijsten"] == {"GR2018": {"nrs": [4], "via": "gezamenlijk"}, "GR2022": {"nrs": [4]}}
    assert op_id["christenunie-sgp"]["lijsten"]["GR2022"] == {"nrs": [4], "via": "onderdelen", "ontbreekt": ["sgp"]}
    assert op_id["lindehoeve-lokaal"]["lijsten"] == {"GR2018": {"nrs": [1]}, "GR2022": {"nrs": [1]}}

    # Vooruitblik uit het register gaat mee naar het manifest, en alleen waar het staat.
    eigen_register = Register({"partijen": [
        {"id": "roos", "naam": "Roos", "kleur": "#111111"}, {"id": "eik", "naam": "Eik", "kleur": "#222222"},
        {"id": "linde", "naam": "Linde", "kleur": "#333333"},
        {"id": "roos-eik", "naam": "Roos en Eik", "kort": "RE", "kleur": "#444444",
         "schrijfwijzen": ["Roos / Eik"], "onderdelen": ["roos", "eik"], "vooruitblik": True}]})
    gr26 = {"id": "GR2026", "soort": "GR", "datum": "2026-03-18"}

    def proefdorp(instellingen, met_eigen_lijst=False):
        """Proefdorp: drie lokale partijen en drie landelijke, eerst samen en later apart of andersom."""
        toewijzing = Partijtoewijzing(eigen_register, "Proefdorp", instellingen)
        lijsten = {"GR2022": ["Lokaal Belang", "Dorpspartij", "Oude Partij", "Roos / Eik", "Linde"],
                   "GR2026": ["Lokaal Belang", "Dorpspartij", "Oude Partij", "Roos", "Eik", "Linde / Roos"]}
        if met_eigen_lijst:
            lijsten["GR2026"] = ["Samen Lokaal", "Oude Partij", "Roos", "Eik"]
        sleutels = {(v["id"], nr): toewijzing.registreer(v, nr, naam)
                    for v in (gr22, gr26) for nr, naam in enumerate(lijsten[v["id"]], start=1)}
        partijen, ids = toewijzing.afronden()
        verwante_lijsten(partijen, {v: {"lijsten": [{"nr": nr, "partij": ids[sleutels[(v, nr)]]}
                                                    for nr in range(1, len(namen) + 1)]} for v, namen in lijsten.items()})
        return {p["id"]: p for p in partijen}

    samen = {"id": "samen-lokaal", "naam": "Samen Lokaal", "onderdelen": ["lokaal-belang", "dorpspartij"]}
    dorp = proefdorp({"partijen": {"lokaal-belang": {"kleur": "#abcdef"}}, "samenvoegingen": [samen]})
    assert dorp["roos-eik"]["vooruitblik"] is True and dorp["roos-eik"]["naam"] == "Roos en Eik"
    assert dorp["roos-eik"]["lijsten"] == {"GR2022": {"nrs": [4]}, "GR2026": {"nrs": [4, 5], "via": "onderdelen"}}
    # Een combinatie die de pijplijn zelf uit een lijstnaam afleidt is geen aangekondigde samenvoeging.
    assert dorp["roos-linde"]["onderdelen"] == ["roos", "linde"] and "vooruitblik" not in dorp["roos-linde"]
    assert all("vooruitblik" not in dorp[p] for p in ("roos", "eik", "linde", "lokaal-belang", "oude-partij"))
    # De lokale samenvoeging uit de config: een partij erbij, als optelsom van haar onderdelen.
    lokaal = dorp["samen-lokaal"]
    assert lokaal["vooruitblik"] is True and lokaal["onderdelen"] == ["lokaal-belang", "dorpspartij"]
    assert lokaal["soort"] == "lokaal" and lokaal["kort"] == "Samen Lokaal" and lokaal["kleur"] == "#abcdef"
    assert lokaal["lijsten"] == {"GR2022": {"nrs": [1, 2], "via": "onderdelen"}, "GR2026": {"nrs": [1, 2], "via": "onderdelen"}}
    assert dorp["lokaal-belang"]["lijsten"] == {"GR2022": {"nrs": [1]}, "GR2026": {"nrs": [1]}}, "de onderdelen houden hun eigen lijst"
    assert "samen-lokaal" not in proefdorp({}), "zonder config geen samenvoeging"
    # Doet de combinatie inmiddels onder haar eigen naam mee, dan loopt de reeks door.
    later = proefdorp({"samenvoegingen": [dict(samen, kort="SL")]}, met_eigen_lijst=True)
    assert later["samen-lokaal"]["lijsten"] == {"GR2022": {"nrs": [1, 2], "via": "onderdelen"}, "GR2026": {"nrs": [1]}}
    assert later["samen-lokaal"]["kort"] == "SL" and later["samen-lokaal"]["vooruitblik"] is True
    assert later["dorpspartij"]["lijsten"]["GR2026"] == {"nrs": [1], "via": "gezamenlijk"}
    # Een fout in de config stopt de bouw, met de gemeente en de samenvoeging erbij.
    for fout, verwacht in (
            (dict(samen, onderdelen=["lokaal-belang", "bestaat-niet"]), "is geen partij in deze gemeente"),
            (dict(samen, onderdelen=["lokaal-belang"]), "ten minste twee onderdelen"),
            (dict(samen, naam=""), "zijn verplicht"),
            (dict(samen, id="Samen Lokaal"), "zijn verplicht"),
            (dict(samen, id="roos"), "is van een landelijke partij"),
            (dict(samen, id="tweede", onderdelen=["roos", "eik"]), "vormen samen al 'roos-eik'"),
            # Het kenmerk van een bestaande partij die er niets mee te maken heeft: Oude Partij stond
            # beide keren naast Lokaal Belang en Dorpspartij op het stembiljet. Zonder deze weigering
            # kreeg ze hun stemmen niet, maar wel hun leden op haar kansenkaart.
            (dict(samen, id="oude-partij"), "had bij GR2022, GR2026 een eigen lijst naast die van onderdeel 'lokaal-belang'")):
        try:
            proefdorp({"samenvoegingen": [fout]})
        except ValueError as melding:
            assert "Proefdorp: samenvoeging" in str(melding) and verwacht in str(melding), (fout, str(melding))
        else:
            raise AssertionError(f"deze samenvoeging had de bouw moeten stoppen: {fout}")

    # Eén verkiezing naast een onderdeel is genoeg, ook als de partij later alleen overblijft.
    try:
        proefdorp({"samenvoegingen": [dict(samen, id="oude-partij", onderdelen=["lokaal-belang", "dorpspartij"])]},
                  met_eigen_lijst=True)
    except ValueError as melding:
        assert "had bij GR2022 een eigen lijst naast" in str(melding) and "doet niet naast haar eigen onderdelen mee" in str(melding)
    else:
        raise AssertionError("Oude Partij is niet de samenvoeging van Lokaal Belang en Dorpspartij")

    # Uitzonderingsregels voor stembureaus.
    bureau = {"naam": "Sporthal", "postcode": "1234AB", "soort": "vast"}
    _pas_regels_toe(bureau, "GR2022", [{"postcode": "1234AB", "wordt": {"soort": "station"}},
                                       {"naam": "zwembad", "wordt": {"soort": "bijzonder"}}])
    assert bureau["soort"] == "station" and bureau["handmatig"] == ["soort"]
    assert naam_verkiezing(gr22) == "Gemeenteraad 2022"

    # Toerekening: een buurt zonder stembureau hoort bij het dichtstbijzijnde gewone stembureau.
    kaart = {"buurten": [{"code": "A", "midden": [5.0, 52.0]}, {"code": "B", "midden": [5.01, 52.0]},
                         {"code": "C", "midden": [5.05, 52.0]}]}
    bureaus = [{"id": "sb01", "soort": "vast", "buurt": "A", "punt": [5.0, 52.0]},
               {"id": "sb02", "soort": "station", "buurt": "B", "punt": [5.01, 52.0]},
               {"id": "sb03", "soort": "vast", "buurt": "C", "punt": [5.05, 52.0]}]
    assert reken_buurten_toe(bureaus, kaart) == {"B": "A"}, "een station maakt van B geen buurt met eigen cijfers"
    print("bouwen: zelftest geslaagd")


if __name__ == "__main__":
    if "--zelftest" in sys.argv:
        zelftest()
    else:
        bouw(online="--zonder-netwerk" not in sys.argv, vers="--vers" in sys.argv)
