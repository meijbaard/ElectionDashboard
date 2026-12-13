#!/usr/bin/env python3
"""Zetelverdeling volgens de Kieswet (hoofdstuk P), voor gemeenteraden.

Twee stelsels, afhankelijk van de grootte van de raad:

  - 19 zetels of meer: restzetels één voor één naar de lijst met het grootste
    gemiddelde aantal stemmen per zetel (D'Hondt). Elke lijst doet mee.
  - minder dan 19 zetels: restzetels naar de grootste overschotten, waarbij
    alleen lijsten meedoen die ten minste 75% van de kiesdeler haalden. Zijn
    er daarna nog zetels over, dan gaan die naar de grootste gemiddelden, met
    hoogstens één zetel per lijst.

Het verschil is geen detail: in Woudenberg (17 zetels) geeft D'Hondt bij de
GR 2026 GemeenteBelangen 7 zetels en de VVD 0; de wet en de officiële uitslag
geven 6 en 1.

Twee uitzonderingen zitten er ook in, omdat ze in echte uitslagen voorkomen:
een lijst kan niet meer zetels krijgen dan ze kandidaten heeft (Enkhuizen
2022: een lijst met één kandidaat haalde stemmen voor twee zetels), en tot en
met 2017 konden lijsten een lijstencombinatie aangaan, die bij de verdeling
als één lijst telde.

Breuken worden exact gerekend (fractions), want een afrondingsfout op de
kiesdeler kan een restzetel verleggen. Bij een gelijke stand beslist in het
echt het lot; hier wint de lijst met de meeste stemmen en daarna het laagste
lijstnummer, en de uitkomst meldt dat er geloot zou zijn.

Dezelfde regels staan in app/src/lib/zetels.ts voor de simulator; beide
worden getoetst met de gevallen in pijplijn/toetsgevallen/zetels.json.

Gebruik:
    python3 pijplijn/zetels.py --zelftest
"""

import json
import sys
from fractions import Fraction
from pathlib import Path

GRENS_KLEINE_RAAD = 19
DREMPEL_OVERSCHOT = Fraction(3, 4)


def stelsel_voor(zetels):
    return "gemiddelden" if zetels >= GRENS_KLEINE_RAAD else "overschotten"


def _beste(kandidaten, waarde, stemmen):
    """Kiest de lijst met de hoogste waarde; geeft ook terug of er een gelijke stand was."""
    hoogste = max(waarde(k) for k in kandidaten)
    gelijk = [k for k in kandidaten if waarde(k) == hoogste]
    gelijk.sort(key=lambda k: (-stemmen[k], k))
    return gelijk[0], len(gelijk) > 1


def verdeel(stemmen, zetels, stelsel=None, kandidaten=None, combinaties=None):
    """Verdeelt `zetels` over lijsten.

    stemmen:     stemmenaantallen, op lijstvolgorde.
    kandidaten:  aantal kandidaten per lijst (optioneel). Een lijst kan niet
                 meer zetels krijgen dan ze kandidaten heeft; wat ze teveel
                 zou krijgen gaat naar de andere lijsten (lijstuitputting).
    combinaties: lijstencombinaties zoals die tot en met 2017 bestonden
                 (optioneel): groepen van lijstindexen die samen als één
                 lijst meededen.

    Geeft {'zetels': [...], 'kiesdeler': float, 'stelsel': ..., 'stappen': [...],
           'loting': bool, 'uitgeput': [lijsten], 'combinaties': [[lijsten]]}.
    """
    stelsel = stelsel or stelsel_voor(zetels)
    aantal = len(stemmen)
    plafond = list(kandidaten) if kandidaten else [zetels] * aantal
    uitkomst = _verdeel(stemmen, zetels, stelsel, plafond)
    uitkomst["combinaties"] = []
    if not combinaties:
        return uitkomst

    # Een lijst die op eigen kracht geen zetel haalde deed niet mee in de
    # combinatie; bleef er dan maar één lijst over, dan verviel de combinatie.
    groepen = []
    for combinatie in combinaties:
        leden = sorted(i for i in combinatie if uitkomst["zetels"][i] > 0)
        if len(leden) >= 2:
            groepen.append(leden)
    if not groepen:
        return uitkomst

    in_groep = {i for groep in groepen for i in groep}
    eenheden = sorted([[i] for i in range(aantal) if i not in in_groep] + groepen, key=lambda e: e[0])
    samen = _verdeel([sum(stemmen[i] for i in e) for e in eenheden], zetels, stelsel,
                     [sum(plafond[i] for i in e) for e in eenheden])
    verdeling = [0] * aantal
    stappen = []
    for stap in samen["stappen"]:
        stap = dict(stap)
        stap["lijsten"] = eenheden[stap.pop("lijst")]
        if "van" in stap:
            stap["van"] = eenheden[stap["van"]]
        stappen.append(stap)
    loting = samen["loting"]
    for eenheid, gekregen in zip(eenheden, samen["zetels"]):
        if len(eenheid) == 1:
            verdeling[eenheid[0]] = gekregen
            continue
        # Binnen de combinatie: eigen kiesdeler, restzetels naar de grootste overschotten.
        binnen = _binnen_combinatie([stemmen[i] for i in eenheid], gekregen)
        loting = loting or binnen["loting"]
        for i, z in zip(eenheid, binnen["zetels"]):
            verdeling[i] = z
        stappen.append({"soort": "combinatie", "lijsten": eenheid, "aantal": gekregen, "verdeling": binnen["zetels"]})
    return {"zetels": verdeling, "kiesdeler": samen["kiesdeler"], "stelsel": stelsel, "stappen": stappen,
            "loting": loting, "uitgeput": [], "combinaties": groepen}


def _binnen_combinatie(stemmen, zetels):
    totaal = sum(stemmen)
    if zetels <= 0 or totaal <= 0:
        return {"zetels": [0] * len(stemmen), "loting": False}
    kiesdeler = Fraction(totaal, zetels)
    toegekend = [int(s // kiesdeler) for s in stemmen]
    rest = zetels - sum(toegekend)
    kandidaten = list(range(len(stemmen)))
    loting = False
    while rest > 0 and kandidaten:
        lijst, geloot = _beste(kandidaten, lambda i: stemmen[i] - toegekend[i] * kiesdeler, stemmen)
        toegekend[lijst] += 1
        kandidaten.remove(lijst)
        rest -= 1
        loting = loting or geloot
    return {"zetels": toegekend, "loting": loting}


def _verdeel(stemmen, zetels, stelsel, plafond):
    """De verdeling zonder lijstencombinaties; `plafond` is het aantal kandidaten per lijst."""
    aantal = len(stemmen)
    totaal = sum(stemmen)
    uitkomst = {"zetels": [0] * aantal, "kiesdeler": None, "stelsel": stelsel, "stappen": [],
                "loting": False, "uitgeput": []}
    if totaal <= 0 or zetels <= 0:
        return uitkomst

    kiesdeler = Fraction(totaal, zetels)
    vol = [int(stemmen[i] // kiesdeler) for i in range(aantal)]
    toegekend = [min(vol[i], plafond[i]) for i in range(aantal)]
    uitkomst["kiesdeler"] = float(kiesdeler)
    stappen = [{"soort": "vol", "lijst": i, "aantal": toegekend[i]} for i in range(aantal) if toegekend[i]]
    rest = zetels - sum(toegekend)
    alle = list(range(aantal))
    uitgeput = set(i for i in alle if vol[i] > plafond[i])

    def kan_nog(i):
        if toegekend[i] < plafond[i]:
            return True
        uitgeput.add(i)
        return False

    def gemiddelde(i):
        return Fraction(stemmen[i], toegekend[i] + 1)

    def ken_toe(lijst, soort, waarde, geloot):
        nonlocal rest
        toegekend[lijst] += 1
        rest -= 1
        stappen.append({"soort": soort, "lijst": lijst, "waarde": round(float(waarde), 3), "loting": geloot})
        if geloot:
            uitkomst["loting"] = True

    if stelsel == "gemiddelden":
        while rest > 0:
            kandidaten = [i for i in alle if stemmen[i] > 0 and kan_nog(i)]
            if not kandidaten:
                break
            lijst, geloot = _beste(kandidaten, gemiddelde, stemmen)
            ken_toe(lijst, "gemiddelde", gemiddelde(lijst), geloot)
    else:
        def overschot(i):
            return stemmen[i] - vol[i] * kiesdeler

        drempel = DREMPEL_OVERSCHOT * kiesdeler
        in_aanmerking = [i for i in alle if stemmen[i] > 0 and stemmen[i] >= drempel]
        while rest > 0:
            kandidaten = [i for i in in_aanmerking if kan_nog(i)]
            if not kandidaten:
                break
            lijst, geloot = _beste(kandidaten, overschot, stemmen)
            ken_toe(lijst, "overschot", overschot(lijst), geloot)
            in_aanmerking.remove(lijst)
        # Zetels over nadat elke lijst boven de drempel er één kreeg: verder
        # met grootste gemiddelden, hoogstens één per lijst per ronde. Meer
        # dan één ronde komt alleen voor als lijsten uitgeput raken.
        while rest > 0:
            nog_niet = [i for i in alle if stemmen[i] > 0 and kan_nog(i)]
            if not nog_niet:
                break
            while rest > 0 and nog_niet:
                lijst, geloot = _beste(nog_niet, gemiddelde, stemmen)
                ken_toe(lijst, "gemiddelde", gemiddelde(lijst), geloot)
                nog_niet.remove(lijst)

    # Artikel P 9: een lijst met de volstrekte meerderheid van de stemmen maar
    # niet van de zetels krijgt er één bij, ten koste van de lijst die de
    # laatste restzetel kreeg.
    for i in alle:
        if 2 * stemmen[i] > totaal and 2 * toegekend[i] <= zetels and toegekend[i] < plafond[i]:
            laatste = next((s for s in reversed(stappen) if s["soort"] != "vol" and s["lijst"] != i), None)
            if laatste:
                toegekend[laatste["lijst"]] -= 1
                toegekend[i] += 1
                stappen.append({"soort": "meerderheid", "lijst": i, "van": laatste["lijst"]})

    uitkomst["zetels"] = toegekend
    uitkomst["stappen"] = stappen
    uitkomst["uitgeput"] = sorted(uitgeput)
    return uitkomst


def marges(stemmen, zetels, stelsel=None):
    """Hoeveel stemmen elke lijst extra nodig had voor een zetel erbij, en hoeveel ze kon missen.

    Uitgerekend door te proberen (tweedeling): dat blijft kloppen voor beide
    stelsels zonder de regels een tweede keer uit te schrijven. De andere
    lijsten houden hun stemmen; het gaat om 'nieuwe' kiezers.
    """
    basis = verdeel(stemmen, zetels, stelsel)["zetels"]
    totaal = sum(stemmen)
    uitkomst = []
    for i in range(len(stemmen)):
        def zetels_bij(extra):
            proef = list(stemmen)
            proef[i] = max(0, proef[i] + extra)
            return verdeel(proef, zetels, stelsel)["zetels"][i]

        winst = None
        if basis[i] < zetels:
            laag, hoog = 0, max(1, totaal)
            while zetels_bij(hoog) <= basis[i] and hoog < 64 * max(1, totaal):
                hoog *= 2
            if zetels_bij(hoog) > basis[i]:
                while hoog - laag > 1:
                    midden = (laag + hoog) // 2
                    if zetels_bij(midden) > basis[i]:
                        hoog = midden
                    else:
                        laag = midden
                winst = hoog
        verlies = None
        if basis[i] > 0:
            laag, hoog = 0, stemmen[i]
            while hoog - laag > 1:
                midden = (laag + hoog) // 2
                if zetels_bij(-midden) < basis[i]:
                    hoog = midden
                else:
                    laag = midden
            verlies = hoog
        uitkomst.append({"tot_volgende_zetel": winst, "marge_laatste_zetel": verlies})
    return uitkomst


def zelftest():
    gevallen = json.loads((Path(__file__).parent / "toetsgevallen" / "zetels.json").read_text(encoding="utf-8"))
    for geval in gevallen["gevallen"]:
        uit = verdeel(geval["stemmen"], geval["zetels"], geval.get("stelsel"),
                      geval.get("kandidaten"), geval.get("combinaties"))
        assert uit["zetels"] == geval["verwacht"], (geval["naam"], uit["zetels"], geval["verwacht"])
        assert sum(uit["zetels"]) == geval["zetels"]
        assert uit["loting"] == geval.get("loting", False), (geval["naam"], "loting")
    # Marges: precies dat aantal stemmen erbij levert de zetel op, één minder niet.
    stemmen, zetels = [2231, 3000, 766, 1040, 615, 366], 17
    basis = verdeel(stemmen, zetels)["zetels"]
    for i, m in enumerate(marges(stemmen, zetels)):
        if m["tot_volgende_zetel"]:
            ruim, krap = list(stemmen), list(stemmen)
            ruim[i] += m["tot_volgende_zetel"]
            krap[i] += m["tot_volgende_zetel"] - 1
            assert verdeel(ruim, zetels)["zetels"][i] == basis[i] + 1
            assert verdeel(krap, zetels)["zetels"][i] == basis[i]
        if m["marge_laatste_zetel"]:
            minder, net = list(stemmen), list(stemmen)
            minder[i] -= m["marge_laatste_zetel"]
            net[i] -= m["marge_laatste_zetel"] - 1
            assert verdeel(minder, zetels)["zetels"][i] == basis[i] - 1
            assert verdeel(net, zetels)["zetels"][i] == basis[i]
    assert verdeel([], 5)["zetels"] == [] and verdeel([0, 0], 5)["zetels"] == [0, 0]
    print(f"zetels: zelftest geslaagd ({len(gevallen['gevallen'])} gevallen)")


if __name__ == "__main__":
    if "--zelftest" in sys.argv:
        zelftest()
    else:
        print(__doc__)
