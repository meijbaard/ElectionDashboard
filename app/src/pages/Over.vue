<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { laadBegrippen, laadBronnen } from '../lib/data.ts'
import type { Begrip, Bron } from '../lib/soorten.ts'

const bronnen = ref<Bron[]>([])
const begrippen = ref<Begrip[]>([])
const fout = ref(false)
onMounted(async () => {
  try {
    const [b, g] = await Promise.all([laadBronnen(), laadBegrippen()])
    bronnen.value = b.bronnen
    begrippen.value = g.begrippen
  } catch { fout.value = true }
})
</script>

<template>
  <div class="pagina">
    <h1 class="section-title">Over de cijfers</h1>
    <p class="section-sub">
      Dit dashboard wordt rechtstreeks opgebouwd uit de officiële uitslagbestanden van de Kiesraad. Er worden geen cijfers
      met de hand overgenomen. Hieronder staat wat je wel en niet uit de cijfers kunt afleiden.
    </p>

    <section class="card">
      <h2>Wat je moet weten voor je conclusies trekt</h2>
      <dl class="punten">
        <dt>Een stembureau is geen buurt</dt>
        <dd>
          Je mag in elk stembureau van je gemeente stemmen. De uitslag van een stembureau zegt dus wie dáár stemde, niet wie er
          woont. De cijfers per buurt zijn de optelsom van de gewone stembureaus in die buurt: een benadering.
        </dd>
        <dt>Stations en bijzondere stembureaus tellen niet mee per buurt</dt>
        <dd>
          Een stembureau op een station, een mobiel stembureau, briefstemmen en vervroegd stemmen trekken kiezers uit de hele
          gemeente. Ze tellen mee in het gemeentetotaal en staan op de kaart, maar niet in de buurtcijfers.
        </dd>
        <dt>Buurten zonder stembureau lenen een uitslag</dt>
        <dd>
          Waar geen stembureau staat, toont de kaart de uitslag van de buurt met het dichtstbijzijnde stembureau, lichter en met
          een stippelrand. Dat is een aanname over waar de bewoners stemmen. Zulke buurten tellen nergens dubbel mee.
        </dd>
        <dt>Opkomst bestaat alleen voor de hele gemeente</dt>
        <dd>
          Het aantal kiesgerechtigden per stembureau is in de bronbestanden een verdeelsleutel of ontbreekt, en zegt niets over
          de buurt. Daarom staat er geen opkomst per buurt of stembureau.
        </dd>
        <dt>Stembureaus verhuizen</dt>
        <dd>
          Van verkiezing tot verkiezing komen er stembureaus bij en vallen er af. Een verschuiving in een buurt kan dus ook komen
          doordat er een stembureau bij kwam of verdween.
        </dd>
        <dt>Partijen door de jaren</dt>
        <dd>
          Partijen gaan samen, splitsen en veranderen van naam. Waar een partij onder een andere vlag meedeed (een gezamenlijke
          lijst, of twee partijen die later samengingen) staat er een sterretje bij het cijfer, met uitleg.
        </dd>
        <dt>Winst en verlies uitsplitsen, en samen bewogen</dt>
        <dd>
          Op de pagina Door de jaren is de winst of het verlies van een partij tussen de laatste twee verkiezingen van één soort in twee
          delen gesplitst. 'Door opkomst' is wat de partij had gewonnen of verloren als haar aandeel gelijk was gebleven en alleen het
          aantal stemmers veranderde; 'door aandeel' is de rest. Samen is dat precies het verschil in stemmen. Bij één buurt heet het
          eerste deel 'door meer of minder stemmen in de stembureaus van de buurt': een opkomst per buurt bestaat niet, want je mag
          overal in de gemeente stemmen. Daaronder staat per buurt de verandering in aandeel van elke partij, met de samenhang per
          paar partijen. Die samenhang (r) zet elke partij af tegen haar eigen gemiddelde over de buurten: dicht bij +1 deed de ander
          het beter dan gemiddeld waar de een dat deed, dicht bij −1 juist slechter. Twee partijen die overal verloren, kunnen zo
          toch een negatieve r hebben. Dat is een aanwijzing, geen bewijs dat kiezers van de ene naar de andere partij gingen: het
          zijn weinig buurten, en alleen buurten met beide keren evenveel eigen stembureaus tellen mee. Op de pagina Wijkprofiel
          staat dezelfde verschuiving per buurt naast de cijfers van het CBS, afgezet tegen de buurten samen: de stemmen van die
          vergelijkbare buurten opgeteld, zonder stations en bijzondere stembureaus, zodat buurt en maatstaf dezelfde stemmen tellen.
        </dd>
        <dt>De zetelberekening is nagerekend</dt>
        <dd>
          De rekenregels (Kieswet, hoofdstuk P) zijn getoetst tegen de vastgestelde uitslag van alle gemeenteraadsverkiezingen
          van 2014 tot en met 2026 in heel Nederland: 1.370 van de 1.373 uitslagen komen exact uit, de andere drie zijn door
          het lot beslist. Het onderdeel 'Wat als' is een rekenvoorbeeld, geen voorspelling.
        </dd>
        <dt>Vooruitblik op een samenvoeging</dt>
        <dd>
          Partijen die hebben aangekondigd samen te gaan, zoals GroenLinks en PvdA als PRO, deden bij de laatste raadsverkiezing
          soms nog apart mee. Op de pagina Zetels voeg je hun lijsten met één klik samen en zie je wat dezelfde stemmen als één
          lijst hadden opgeleverd; in het campagnedeel heeft zo'n samenvoeging een eigen kansenkaart. Dat is rekenen met de
          uitslag van toen, geen voorspelling. De optelsom is een bovengrens: een samenvoeging houdt zelden elke kiezer vast.
          Daarom staat er in het campagnedeel ook wat er gebeurt bij 95, 90 en 85 procent behoud. Kiezers die afhaken gaan in
          die som naar niemand en de andere lijsten houden hun stemmen; waar ze in het echt heen gaan, is niet uit een uitslag
          af te leiden.
        </dd>
        <dt>Voorkeurstemmen</dt>
        <dd>
          Je stemt altijd op een kandidaat; de stemmen op alle kandidaten samen zijn de stemmen van de lijst. Een stem op een
          ander dan de lijsttrekker wordt meestal een voorkeurstem genoemd. Het dashboard toont van raadsverkiezingen wat elke
          kandidaat haalde, per stembureau. Een kandidaat die de voorkeurdrempel haalt, gaat voor op de lijstvolgorde zolang
          de lijst zetels heeft. Die drempel is 25% van de kiesdeler, en 50% in een raad met minder dan 19 zetels. Er staat
          alleen 'gekozen' bij een kandidaat als de officiële uitslag van de Kiesraad dat bevestigt; anders staat er alleen
          of de drempel gehaald is.
        </dd>
        <dt>Fouten in de bron worden gemeld, niet weggepoetst</dt>
        <dd>
          Waar een bronbestand aantoonbaar niet klopt en het juiste getal eruit af te leiden is, staat dat als aantekening bij de
          uitslag.
        </dd>
        <dt>Wat openbaar is en wat een account vraagt</dt>
        <dd>
          Alle uitslagen zijn voor iedereen te zien, ook de stemmen per kandidaat: het zijn officiële cijfers van de Kiesraad.
          Alleen het campagnedeel vraagt een account. Dat zijn de kansenkaart en de wijkduiding, waarmee een partij haar eigen
          campagne plant.
        </dd>
      </dl>
    </section>

    <p v-if="fout" class="melding" role="alert">De lijst met bronnen en begrippen kon niet worden geladen.</p>

    <section v-if="bronnen.length" class="card" style="margin-top: 16px">
      <h2>Bronnen</h2>
      <div class="tabel-wrap">
        <table class="tabel">
          <thead><tr><th>Bron</th><th>Wat</th><th>Licentie</th></tr></thead>
          <tbody>
            <tr v-for="b in bronnen" :key="b.id">
              <td><a :href="b.url" rel="noopener">{{ b.naam }}</a><div class="gedempt">{{ b.houder }}</div></td>
              <td>{{ b.omschrijving }}</td>
              <td>{{ b.licentie }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="begrippen.length" class="card" style="margin-top: 16px">
      <h2>Begrippen</h2>
      <dl class="punten">
        <template v-for="b in begrippen" :key="b.id">
          <dt :id="`begrip-${b.id}`">{{ b.naam }}</dt>
          <dd>{{ b.uitleg }}</dd>
        </template>
      </dl>
    </section>
  </div>
</template>

<style scoped>
.punten { margin: 8px 0 0; display: grid; gap: 4px; }
.punten dt { font-weight: 600; margin-top: 10px; }
.punten dd { margin: 0; color: var(--text-muted); max-width: 75ch; }
</style>
