# De schil

De site van het verkiezingsdashboard: Vue 3, vue-router, Pinia, Vite en TypeScript (strict),
met Chart.js voor grafieken en Leaflet voor de kaart. Geen CDN, geen webfonts: alles komt
uit het eigen bouwsel. De enige aanvraag naar buiten is de kaartondergrond van PDOK.

```bash
npm ci
npm run dev        # ontwikkelen; leest ../data rechtstreeks
npm test           # rekenkernen (node --test)
npm run build      # typecontrole + bouwen naar dist/, met een kopie van ../data
npm run preview    # het bouwsel bekijken op poort 4173
```

## Adressen

| Adres | Pagina |
|---|---|
| `/` | Gemeente kiezen |
| `/<gemeente>` | Uitslag van één verkiezing: lijsten, opkomst, stembureaus |
| `/<gemeente>/kaart` | Buurten ingekleurd: grootste lijst, aandeel of verschil met de gemeente |
| `/<gemeente>/jaren` | Partijen en opkomst door de jaren, voor de gemeente of één buurt |
| `/<gemeente>/zetels` | Zetelverdeling, de berekening stap voor stap, en 'wat als' |
| `/<gemeente>/wijken` | CBS-wijkprofiel per buurt, naast de uitslag |
| `/over` | Bronnen, begrippen en kanttekeningen |
| `/login` | Inloggen, een uitnodiging aannemen, wachtwoord vergeten |
| `/account` | Het eigen account: beveiliging, en voor wie beheert: mensen toelaten |
| `/<gemeente>/partij/<partij>/kansen` | **Afgeschermd.** Kansenkaart: waar valt iets te halen |
| `/<gemeente>/partij/<partij>/voorkeur` | **Afgeschermd.** Voorkeurstemmen per kandidaat en buurt |
| `/<gemeente>/partij/<partij>/duiding` | **Afgeschermd.** Kansenkaart naast het CBS-wijkprofiel |

De gekozen verkiezing staat in het adres (`?v=GR2026`), zodat elke weergave te delen is.
De server moet onbekende paden naar `index.html` sturen (history-modus).

## Het partijdeel

De pagina's zelf zijn openbare code; afgeschermd zijn de bestanden onder `/partij-data/`.
De schil vraagt bij `/api/ik` wie er is ingelogd en verbergt daarmee het menu, maar of een
bezoeker een bestand krijgt beslist de server bij elke aanvraag (401 niet ingelogd,
403 geen toegang tot deze partij of gemeente).

Bij `npm run dev` serveert Vite de map `../afgeschermd/` en een proefsessie als beheerder,
zodat het partijdeel zonder server te ontwikkelen is. Dat gebeurt alleen in de
ontwikkelserver: `npm run build` neemt niets afgeschermds mee naar `dist/`. Inloggen zelf
werkt in die stand niet. Wie de pagina's `/login` en `/account` wil ontwikkelen, start de api
uit `deploy/api` en zet `VERKIEZINGEN_API` (zie [deploy/README.md](../deploy/README.md)): dan
gaat `/api/` daarheen en bewaakt de ontwikkelserver `/partij-data/` zoals nginx dat doet.

De schil bewaart geen wachtwoord, code of token. Het sessiecookie is voor scripts
onleesbaar; een eenmalige link draagt zijn token in het fragment (`/login#uitnodiging=…`),
dat de browser nooit naar een server stuurt, en de pagina haalt het meteen uit de adresbalk.

De server staat alleen scripts van het eigen adres toe (`Content-Security-Policy`). Daarom
staat er geen script in `index.html` zelf: het thema komt uit `public/thema.js`.

## Opbouw

| Map | Wat |
|---|---|
| `src/lib/` | Pure functies met toetsen: `zetels.ts` (Kieswet hoofdstuk P), `uitslag.ts`, `kleur.ts`, `opmaak.ts`; `data.ts` haalt de bestanden op; `paginas.ts` is het register van pagina's |
| `src/stores/` | De gekozen gemeente en verkiezing; het thema |
| `src/components/` | Gedeelde onderdelen: staven, zetelbalk, kaart, lijngrafiek, spreiding; `account/` voor de pagina Account |
| `src/pages/` | Eén bestand per pagina |
| `src/assets/base.css` | De ontwerptokens (Grafiet, licht en donker) |

## Afspraken

- **De schil rekent niet opnieuw wat de pijplijn al weet.** Welke lijst bij welke partij hoort,
  ook als ze onder een andere vlag meedeed, staat in `manifest.json`; de schil telt alleen op.
- **Eén zetelberekening, twee talen.** `src/lib/zetels.ts` en `pijplijn/zetels.py` worden
  getoetst met dezelfde gevallen (`pijplijn/toetsgevallen/zetels.json`).
- **Bij elke grafiek een tabel**, en kleur is nooit de enige drager: lijnen hebben een eigen
  streep en punt, namen en getallen staan erbij.
- **Partijkleuren zijn de meting**, dus die komen uit de data; al het andere is grijs of komt
  uit de tokens. Een lijn die tegen de achtergrond wegvalt wordt net genoeg bijgesteld
  (`leesbaarOp`).
- **Een nieuwe pagina** is een regel in `src/lib/paginas.ts` en een bestand in `src/pages/`.
  Het veld `toegang` (`openbaar` of `partij`) verbergt alleen; wat afgeschermd is, wordt
  door de server afgeschermd.
