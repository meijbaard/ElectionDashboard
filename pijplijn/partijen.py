#!/usr/bin/env python3
"""Maakt van een lijstnaam uit een EML-bestand een vaste partij.

Dezelfde partij heet door de jaren anders ('Democraten 66 (D66)', 'D66',
'Democraten 66 (D66) - ALDE'). Landelijke partijen staan met hun schrijfwijzen
in config/partijen.json. Wat daar niet in staat is voor de pijplijn een lokale
of kleine partij: die krijgt een kenmerk afgeleid van haar naam, waarbij een
afkorting tussen haakjes niet meetelt, zodat 'Baarnse Onafhankelijke Partij'
en 'Baarnse Onafhankelijke Partij (BOP)' samenvallen.

Een gezamenlijke lijst is in het register de optelsom van haar 'onderdelen'.
Is de samenvoeging van die partijen aangekondigd, dan heeft ze ook
'vooruitblik': bouwen.py zet dat door naar het manifest en kansen.py maakt
dan een kaart voor de combinatie, ook waar de partijen nog apart meededen.

Gebruik:
    python3 pijplijn/partijen.py --zelftest
"""

import re
import sys
import unicodedata

from gemeen import CONFIG, lees_json

# Kleuren voor partijen zonder eigen kleur. Vast en op volgorde van eerste
# verschijnen toegekend, zodat een partij bij elke run dezelfde kleur houdt.
RESERVEKLEUREN = ["#7B6D8D", "#B5651D", "#2E8B8B", "#A23B72", "#5C7C3A", "#C77D0A", "#4F6D9A", "#9A5B4F"]
STANDAARDKLEUR = "#8A8F98"

_HAAKJES = re.compile(r"\s*\([^)]*\)")
_SCHEIDING = re.compile(r"\s*/\s*|\s+-\s+|\s*&\s*|\s*\+\s*|\s+en\s+")


def kaal(tekst):
    """Alleen letters en cijfers, zonder accenten of hoofdletters."""
    ontleed = unicodedata.normalize("NFKD", tekst or "")
    return "".join(c for c in ontleed.lower() if c.isascii() and c.isalnum())


def slug(tekst):
    # Accenten verdwijnen ('één' → 'een') in plaats van een streepje te worden.
    ontleed = "".join(c for c in unicodedata.normalize("NFKD", tekst or "") if not unicodedata.combining(c))
    schoon = "".join(c if (c.isascii() and c.isalnum()) else "-" for c in ontleed.lower())
    return re.sub(r"-+", "-", schoon).strip("-")


def zonder_haakjes(naam):
    return _HAAKJES.sub("", naam or "").strip()


def afkorting(naam):
    """De afkorting tussen haakjes ('(BOP)'), als die er is en kort is."""
    gevonden = re.search(r"\(([^)]{2,12})\)", naam or "")
    if not gevonden:
        return None
    binnen = gevonden.group(1).strip()
    return binnen if binnen.replace(".", "").replace(" ", "").isalnum() and " " not in binnen.strip() else None


class Register:
    def __init__(self, register=None):
        register = register or lees_json(CONFIG / "partijen.json")
        self.partijen = {p["id"]: p for p in register["partijen"]}
        self.volgorde = [p["id"] for p in register["partijen"]]
        self._op_naam = {}
        for partij in register["partijen"]:
            for schrijfwijze in [partij["naam"], *partij.get("schrijfwijzen", [])]:
                self._op_naam[kaal(schrijfwijze)] = partij["id"]
        self._op_onderdelen = {
            frozenset(p["onderdelen"]): p["id"] for p in register["partijen"] if p.get("onderdelen")
        }

    def _bekend(self, naam):
        """Zoekt een landelijke partij bij één naam (geen gezamenlijke lijst)."""
        if kaal(naam) in self._op_naam:
            return self._op_naam[kaal(naam)]
        # 'Staatkundig Gereformeerde Partij (SGP)' → de afkorting volstaat;
        # 'PVV (Partij voor de Vrijheid)' → de naam vóór de haakjes.
        for kandidaat in (afkorting(naam), zonder_haakjes(naam)):
            if kandidaat and kaal(kandidaat) in self._op_naam:
                return self._op_naam[kaal(kandidaat)]
        return None

    def herken(self, naam):
        """Geeft (partij-id, onderdelen) voor een landelijke partij of gezamenlijke lijst, anders None."""
        gevonden = self._bekend(naam)
        if gevonden:
            return gevonden
        delen = [d for d in _SCHEIDING.split(naam or "") if d.strip()]
        if len(delen) < 2 and "-" in (naam or ""):
            # 'PvdA-GroenLinks': een koppelteken zonder spaties is alleen een
            # scheiding als élk deel een bekende partij is ('ChristenUnie' niet).
            delen = [d for d in naam.split("-") if d.strip()]
        if len(delen) >= 2:
            ids = [self._bekend(d) for d in delen]
            if all(ids) and len(set(ids)) == len(ids):
                # Onderdelen die zelf een combinatie zijn tellen als hun delen.
                plat = []
                for id_ in ids:
                    plat.extend(self.partijen[id_].get("onderdelen", [id_]))
                bestaand = self._op_onderdelen.get(frozenset(plat))
                if bestaand:
                    return bestaand
                return self._nieuwe_combinatie(plat)
        return None

    def _nieuwe_combinatie(self, onderdelen):
        geordend = sorted(set(onderdelen), key=self.volgorde.index)
        id_ = "-".join(geordend)
        if id_ not in self.partijen:
            eerste = self.partijen[geordend[0]]
            self.partijen[id_] = {
                "id": id_,
                "naam": " / ".join(self.partijen[o]["naam"] for o in geordend),
                "kort": "-".join(self.partijen[o].get("kort", self.partijen[o]["naam"]) for o in geordend),
                "kleur": eerste["kleur"],
                "onderdelen": geordend,
            }
            self.volgorde.append(id_)
            self._op_onderdelen[frozenset(geordend)] = id_
        return id_


def lokaal_kenmerk(naam):
    """Kenmerk voor een partij die niet in het register staat."""
    basis = zonder_haakjes(naam) or naam or ""
    return slug(basis) or "naamloos"


def zelftest():
    r = Register()
    gevallen = {
        "VVD": "vvd",
        "Democraten 66 (D66)": "d66",
        "Democraten 66 (D66) - ALDE": "d66",
        "Christen Democratisch Appèl (CDA)": "cda",
        "CDA - Europese Volkspartij": "cda",
        "PVV (Partij voor de Vrijheid)": "pvv",
        "Staatkundig Gereformeerde Partij (SGP)": "sgp",
        "GROENLINKS": "groenlinks",
        "Partij van de Arbeid (P.v.d.A.)": "pvda",
        "P.v.d.A./Europese Sociaaldemocraten": "pvda",
        "GROENLINKS / Partij van de Arbeid (PvdA)": "groenlinks-pvda",
        "GROENLINKS - Partij van de Arbeid (PvdA)": "groenlinks-pvda",
        "Partij van de Arbeid (P.v.d.A.) / GROENLINKS": "groenlinks-pvda",
        "Partij van de Arbeid / GROENLINKS": "groenlinks-pvda",
        "PvdA-GroenLinks": "groenlinks-pvda",
        "ChristenUnie": "christenunie",
        "ChristenUnie-SGP": "christenunie-sgp",
        "Belang Van Nederland (BVNL)": "bvnl",
        "Nieuw Sociaal Contract (NSC)": "nsc",
        "Volt Nederland": "volt",
        "CDA / VVD": "vvd-cda",
        "VoorBaarn": None,
        "Baarnse Onafhankelijke Partij (BOP)": None,
        "Piratenpartij - De Groenen": None,
        "Partij voor de Dieren": "pvdd",
    }
    for naam, verwacht in gevallen.items():
        assert r.herken(naam) == verwacht, (naam, r.herken(naam), verwacht)
    assert r.partijen["vvd-cda"]["onderdelen"] == ["vvd", "cda"]
    # De nieuwe naam van de gezamenlijke lijst wordt ook als lijstnaam herkend.
    assert r.herken("PRO") == "groenlinks-pvda" and r.herken("PRO (GroenLinks-PvdA)") == "groenlinks-pvda"
    assert r.herken("PRO Lindehoeve") is None, "de plaatsnaam haalt bouwen.py eraf, niet het register"
    # Vooruitblik is een uitdrukkelijke keuze per combinatie: niet elke gezamenlijke lijst
    # gaat samen, en een combinatie die de pijplijn zelf samenstelt krijgt het nooit vanzelf.
    assert r.partijen["groenlinks-pvda"].get("vooruitblik") is True
    assert "vooruitblik" not in r.partijen["christenunie-sgp"] and "vooruitblik" not in r.partijen["vvd-cda"]
    assert all(p.get("onderdelen") for p in r.partijen.values() if "vooruitblik" in p), "vooruitblik zonder onderdelen"
    assert lokaal_kenmerk("Baarnse Onafhankelijke Partij (BOP)") == lokaal_kenmerk("Baarnse Onafhankelijke Partij")
    assert lokaal_kenmerk("GemeenteBelangen Woudenberg (GBW)") == "gemeentebelangen-woudenberg"
    assert afkorting("Baarnse Onafhankelijke Partij (BOP)") == "BOP"
    assert afkorting("LTS (Lijst Tinus Snyders)") is None
    assert kaal("Appèl 66!") == "appel66"
    assert slug("Partij één") == "partij-een"
    print("partijen: zelftest geslaagd")


if __name__ == "__main__":
    if "--zelftest" in sys.argv:
        zelftest()
    else:
        print(__doc__)
