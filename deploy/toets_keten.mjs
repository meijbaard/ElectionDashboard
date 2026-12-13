// Het deel van de ketentoets dat van buitenaf vraagt, door nginx heen.
// Gestart door toets_keten.sh; zie daar.
//
// Verzoeken gaan met node:http en niet met fetch: fetch ruimt een pad op
// (../ en %2e%2e verdwijnen) voordat het de deur uit gaat, en juist die
// omwegen moeten hier ongeschonden bij nginx aankomen.

import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { totpCode } from './api/lib.mjs';

const BASIS = new URL(process.env.KETEN_BASIS);
const COMPOSE = process.env.KETEN_COMPOSE.split('\n');
const LOGMAP = process.env.KETEN_LOGMAP;

let aantal = 0;
const fouten = [];
function toets(wat, voorwaarde, toelichting = '') {
  aantal += 1;
  if (voorwaarde) return;
  fouten.push(`${wat}${toelichting ? ` (${toelichting})` : ''}`);
  console.log(`   FOUT ${wat}${toelichting ? ` (${toelichting})` : ''}`);
}

function vraag(methode, pad, { cookie, body, koppen = {} } = {}) {
  return new Promise((klaar, mis) => {
    const tekst = body === undefined ? null : JSON.stringify(body);
    const verzoek = http.request({
      host: BASIS.hostname, port: BASIS.port, method: methode, path: pad,
      headers: {
        Accept: 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        // Wat een browser bij een formulier meestuurt; de api eist het.
        ...(tekst === null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(tekst), Origin: BASIS.origin }),
        ...koppen,
      },
    }, (antwoord) => {
      const delen = [];
      antwoord.on('data', (d) => delen.push(d));
      antwoord.on('end', () => {
        const inhoud = Buffer.concat(delen).toString('utf8');
        let json = null;
        try { json = JSON.parse(inhoud); } catch { /* geen json */ }
        klaar({ status: antwoord.statusCode, koppen: antwoord.headers, tekst: inhoud, json });
      });
    });
    verzoek.on('error', mis);
    if (tekst !== null) verzoek.write(tekst);
    verzoek.end();
  });
}

const compose = (...args) => execFileSync(COMPOSE[0], [...COMPOSE.slice(1), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const beheerscript = (...args) => compose('exec', '-T', 'api', 'node', 'scripts/gebruiker.mjs', ...args);
const tokenUit = (tekst) => /#uitnodiging=([A-Za-z0-9_-]+)/.exec(tekst)?.[1];
const sessieUit = (antwoord) => (antwoord.koppen['set-cookie'] ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith('sessie=')) ?? null;

/** Neemt een uitnodiging aan, stelt een code-app in en geeft het sessiecookie. */
async function wordLid(token, email, wachtwoord) {
  let r = await vraag('POST', '/api/toegang/wachtwoord', { body: { token, wachtwoord } });
  if (r.status !== 200) throw new Error(`wachtwoord kiezen voor ${email}: ${r.status} ${r.tekst}`);
  r = await vraag('POST', '/api/login', { body: { email, wachtwoord } });
  if (r.json?.stap !== 'setup') throw new Error(`inloggen ${email}: ${r.status} ${r.tekst}`);
  const { ticket } = r.json;
  r = await vraag('POST', '/api/setup/totp-start', { body: { ticket } });
  if (!r.json?.geheim) throw new Error(`code-app starten ${email}: ${r.status} ${r.tekst}`);
  r = await vraag('POST', '/api/setup/totp', { body: { ticket, code: totpCode(r.json.geheim) } });
  const cookie = sessieUit(r);
  if (r.status !== 200 || !cookie) throw new Error(`code-app bevestigen ${email}: ${r.status} ${r.tekst}`);
  return cookie;
}

const KOPPEN = ['content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'strict-transport-security'];
const heeftKoppen = (r) => KOPPEN.every((k) => r.koppen[k]);
const EIGEN = '/partij-data/voorbeeldstad/lokaal-belang/kansen.json';
const MERK_EIGEN = 'afgeschermd:voorbeeldstad/lokaal-belang/';
/** Geen enkel antwoord mag iets afgeschermds bevatten dat niet van de eigen partij is. */
const lektIets = (r, eigen = null) => r.tekst.split('afgeschermd:').slice(1).some((rest) => !eigen || !`afgeschermd:${rest}`.startsWith(eigen));
// Het openbare kandidaatbestand dat toets_keten.sh schrijft; de naam is die
// van de eerste kandidaat daar.
const KANDIDATEN = '/data/gemeenten/voorbeeldstad/kandidaten/GR2026.json';
const heeftKandidaat = (r) => r.json?.verkiezing === 'GR2026' && r.json?.lijsten?.[0]?.kandidaten?.[0]?.naam === 'A.B. (Anna) Voorbeeld';
const bewaring = (r) => r.koppen['cache-control'] ?? '';

// ─── 1. openbaar ─────────────────────────────────────────────────────────────
let r = await vraag('GET', '/');
toets('de schil is openbaar', r.status === 200 && r.tekst.includes('<div id="app">'), `status ${r.status}`);
toets('de schil draagt de beveiligingskoppen', heeftKoppen(r));
toets('scripts alleen van het eigen adres', /script-src 'self'(;|$)/.test(r.koppen['content-security-policy'] ?? ''));
toets('de schil heeft geen script in de pagina zelf', !/<script(?![^>]*\bsrc=)[^>]*>/.test(r.tekst));
toets('nginx noemt zijn versie niet', !/\d/.test(r.koppen.server ?? ''));
r = await vraag('GET', '/voorbeeldstad/kaart');
toets('een adres van de schil geeft de schil', r.status === 200 && r.tekst.includes('<div id="app">'));
r = await vraag('GET', '/data/index.json');
toets('de openbare data is openbaar', r.status === 200 && r.json?.gemeenten?.length === 2, `status ${r.status}`);
toets('openbare data draagt de beveiligingskoppen', heeftKoppen(r));
// De voorkeurstemmen per kandidaat zijn openbare data. Ze komen uit dezelfde
// open map als de rest en niet door de poort: dat is te zien aan de bewaarkop,
// en aan het feit dat een cookie er niets aan verandert.
r = await vraag('GET', KANDIDATEN);
toets('de voorkeurstemmen zijn openbaar: 200 zonder sessie', r.status === 200 && heeftKandidaat(r), `status ${r.status}`);
toets('de voorkeurstemmen komen als json', /^application\/json/.test(r.koppen['content-type'] ?? ''), r.koppen['content-type']);
toets('de voorkeurstemmen gaan niet door de poort', /public/.test(bewaring(r)) && !/no-store|private/.test(bewaring(r)), bewaring(r));
toets('de voorkeurstemmen dragen de beveiligingskoppen', heeftKoppen(r));
r = await vraag('GET', KANDIDATEN, { cookie: 'sessie=verzonnen-waarde' });
toets('een verzonnen cookie verandert niets aan de voorkeurstemmen', r.status === 200 && heeftKandidaat(r), `status ${r.status}`);
r = await vraag('GET', '/data/bestaat-niet.json');
toets('ontbrekende data is 404, niet de schil', r.status === 404);
r = await vraag('GET', '/assets/bestaat-niet.js');
toets('een ontbrekend bestand van de schil is 404', r.status === 404);
r = await vraag('GET', '/.env');
toets('verborgen bestanden bestaan niet', r.status === 404);
r = await vraag('GET', '/api/ik');
toets('zonder sessie zegt de api: niet ingelogd', r.status === 200 && r.json?.ingelogd === false);
toets('de api draagt de beveiligingskoppen', heeftKoppen(r));

// ─── 2. zonder sessie is het campagnedeel dicht ──────────────────────────────
r = await vraag('GET', EIGEN);
toets('zonder sessie: 401', r.status === 401 && r.json?.fout && !lektIets(r), `status ${r.status}`);
toets('een 401 wordt nergens bewaard', /no-store/.test(r.koppen['cache-control'] ?? ''));
r = await vraag('GET', EIGEN, { cookie: 'sessie=verzonnen-waarde' });
toets('een verzonnen cookie: 401', r.status === 401 && !lektIets(r));
r = await vraag('GET', '/partij-data/');
toets('de map zelf: dicht', r.status === 401 && !lektIets(r));
r = await vraag('GET', '/api/partijcheck', { koppen: { 'X-Original-Path': EIGEN } });
toets('de poortroute bestaat van buiten niet', r.status === 404, `status ${r.status}`);
r = await vraag('GET', '/_partijcheck');
toets('de interne poort is van buiten niet te bereiken', r.status !== 204 && !lektIets(r) && !r.tekst.includes('"merk"'));

// ─── 3. accounts: een beheerder, een lid van elke soort ──────────────────────
const beheerToken = tokenUit(beheerscript('beheerder', 'beheer@voorbeeld.example', 'Bea Beheerder'));
const beheerder = await wordLid(beheerToken, 'beheer@voorbeeld.example', 'een lange zin voor bea 2026');

async function nodigUit(slug, email, naam, partij, rol) {
  const a = await vraag('POST', `/api/beheer/gemeenten/${slug}/mensen`, { cookie: beheerder, body: { email, naam, partij, rol } });
  if (a.status !== 201) throw new Error(`uitnodigen ${email}: ${a.status} ${a.tekst}`);
  // Een wachtwoord zonder de naam erin: dat weigert de api.
  return wordLid(tokenUit(beheerscript('link', email)), email, `toetszin van vijf losse woorden ${email.length}`);
}
const lid = await nodigUit('voorbeeldstad', 'lia@voorbeeld.example', 'Lia Lid', 'lokaal-belang', 'partij_lid');
const ander = await nodigUit('voorbeeldstad', 'daan@voorbeeld.example', 'Daan Dorp', 'dorpspartij', 'partij_beheerder');
const breed = await nodigUit('proefdorp', 'pien@voorbeeld.example', 'Pien Proef', null, 'partij_lid');
// Rechtstreeks gekoppeld aan de combinatie, en aan geen van de onderdelen.
// Niet meer accounts dan deze vijf: het aanmaken gaat langs de rem op
// inloggen in nginx (twintig verzoeken kort na elkaar), en die moet hier
// niet aanslaan.
const samen = await nodigUit('voorbeeldstad', 'sam@voorbeeld.example', 'Sam Samen', 'samen-verder', 'partij_lid');

// ─── 4. de eigen partij, en niets anders ─────────────────────────────────────
r = await vraag('GET', EIGEN, { cookie: lid });
toets('eigen partij: 200', r.status === 200 && r.json?.merk === 'afgeschermd:voorbeeldstad/lokaal-belang/kansen', `status ${r.status}`);
toets('het campagnedeel wordt nergens bewaard', /no-store/.test(r.koppen['cache-control'] ?? '') && /private/.test(r.koppen['cache-control'] ?? ''));
toets('het campagnedeel draagt de beveiligingskoppen', heeftKoppen(r));
r = await vraag('GET', '/partij-data/voorbeeldstad/lokaal-belang/planning.json', { cookie: lid });
toets('eigen partij, tweede bestand: 200', r.status === 200 && r.json?.merk?.endsWith('lokaal-belang/planning'));
r = await vraag('GET', '/partij-data/voorbeeldstad/dorpspartij/kansen.json', { cookie: lid });
toets('andere partij, zelfde gemeente: 403', r.status === 403 && r.json?.fout && !lektIets(r), `status ${r.status}`);
r = await vraag('GET', '/partij-data/proefdorp/lokaal-belang/kansen.json', { cookie: lid });
toets('zelfde partij, andere gemeente: 403', r.status === 403 && !lektIets(r), `status ${r.status}`);
r = await vraag('GET', '/partij-data/voorbeeldstad/lokaal-belang/bestaat_niet.json', { cookie: lid });
toets('eigen partij, ontbrekend bestand: 404', r.status === 404 && r.json?.fout, `status ${r.status}: ${r.tekst.slice(0, 80)}`);
r = await vraag('GET', '/partij-data/voorbeeldstad/dorpspartij/bestaat_niet.json', { cookie: lid });
toets('andere partij, ontbrekend bestand: 403 en geen 404', r.status === 403);
r = await vraag('GET', '/partij-data/voorbeeldstad/dorpspartij/kansen.json', { cookie: ander });
toets('de andere partij krijgt haar eigen bestand', r.status === 200 && r.json?.merk?.includes('dorpspartij'));
r = await vraag('GET', EIGEN, { cookie: ander });
toets('en niet dat van de eerste', r.status === 403 && !lektIets(r));
r = await vraag('GET', '/partij-data/proefdorp/lokaal-belang/kansen.json', { cookie: breed });
toets('toegang tot alle partijen in een gemeente: 200', r.status === 200);
r = await vraag('GET', EIGEN, { cookie: breed });
toets('maar niet in een andere gemeente', r.status === 403 && !lektIets(r));
r = await vraag('GET', '/partij-data/proefdorp/lokaal-belang/kansen.json', { cookie: beheerder });
toets('de platformbeheerder ziet alles', r.status === 200);

// ─── 4b. de gezamenlijke kaart van een aangekondigde samenvoeging ────────────
// samen-verder = lokaal-belang + dorpspartij, met vooruitblik (api/testdata).
// Wie bij een onderdeel hoort, ziet de gezamenlijke kaart en niet die van het
// andere onderdeel; wie alleen aan de combinatie is gekoppeld, ziet geen van
// de onderdelen. Een combinatie zonder vooruitblik (oud-verbond, waar
// lokaal-belang ook een onderdeel van is) is voor de poort een onbekende
// partij, ook nu er hier een bestand voor klaarstaat.
const SAMEN = '/partij-data/voorbeeldstad/samen-verder/kansen.json';
const MERK_SAMEN = 'afgeschermd:voorbeeldstad/samen-verder/kansen';
const A = '/partij-data/voorbeeldstad/lokaal-belang/kansen.json';
const B = '/partij-data/voorbeeldstad/dorpspartij/kansen.json';
const ZONDER = '/partij-data/voorbeeldstad/oud-verbond/kansen.json';
const ONBEKEND = '/partij-data/voorbeeldstad/bestaat-niet/kansen.json';
r = await vraag('GET', SAMEN, { cookie: lid });
toets('lid van onderdeel A: 200 op de combinatie', r.status === 200 && r.json?.merk === MERK_SAMEN, `status ${r.status}`);
toets('de gezamenlijke kaart wordt nergens bewaard', /no-store/.test(bewaring(r)) && /private/.test(bewaring(r)), bewaring(r));
r = await vraag('GET', '/partij-data/voorbeeldstad/samen-verder/planning.json', { cookie: lid });
toets('lid van onderdeel A: ook het tweede bestand van de combinatie', r.status === 200 && r.json?.merk?.endsWith('samen-verder/planning'), `status ${r.status}`);
r = await vraag('GET', B, { cookie: lid });
toets('lid van onderdeel A: 403 op onderdeel B', r.status === 403 && !lektIets(r), `status ${r.status}`);
r = await vraag('GET', SAMEN, { cookie: ander });
toets('lid van onderdeel B: 200 op de combinatie', r.status === 200 && r.json?.merk === MERK_SAMEN, `status ${r.status}`);
r = await vraag('GET', A, { cookie: ander });
toets('lid van onderdeel B: 403 op onderdeel A', r.status === 403 && !lektIets(r), `status ${r.status}`);
r = await vraag('GET', SAMEN, { cookie: samen });
toets('lid van alleen de combinatie: 200 op de combinatie', r.status === 200 && r.json?.merk === MERK_SAMEN, `status ${r.status}`);
r = await vraag('GET', A, { cookie: samen });
toets('lid van alleen de combinatie: 403 op onderdeel A', r.status === 403 && !lektIets(r), `status ${r.status}`);
r = await vraag('GET', B, { cookie: samen });
toets('lid van alleen de combinatie: 403 op onderdeel B', r.status === 403 && !lektIets(r), `status ${r.status}`);
r = await vraag('GET', SAMEN);
toets('de combinatie zonder sessie: 401', r.status === 401 && !lektIets(r), `status ${r.status}`);
r = await vraag('GET', SAMEN, { cookie: breed });
toets('de combinatie voor een lid uit een andere gemeente: 403', r.status === 403 && !lektIets(r), `status ${r.status}`);
// Zonder vooruitblik: hetzelfde antwoord als bij een partij die niet bestaat.
for (const [wie, cookie] of [['lid van onderdeel A', lid], ['lid van onderdeel B', ander], ['lid van de combinatie', samen]]) {
  const zonder = await vraag('GET', ZONDER, { cookie });
  const onbekend = await vraag('GET', ONBEKEND, { cookie });
  toets(`combinatie zonder vooruitblik: 403 (${wie})`, zonder.status === 403 && !lektIets(zonder), `status ${zonder.status}`);
  toets(`combinatie zonder vooruitblik: zoals een onbekende partij (${wie})`, onbekend.status === 403 && zonder.status === onbekend.status && zonder.tekst === onbekend.tekst,
    `status ${zonder.status} naast ${onbekend.status}`);
}
// Wie alle partijen in een gemeente mag zien, komt wel door de poort; voor
// een combinatie zonder vooruitblik is er dan geen bestand (404), net als
// voor een partij die niet bestaat.
for (const [wie, cookie] of [['alle partijen', breed], ['platformbeheerder', beheerder]]) {
  const zonder = await vraag('GET', '/partij-data/proefdorp/dorp-en-belang/kansen.json', { cookie });
  const onbekend = await vraag('GET', '/partij-data/proefdorp/bestaat-niet/kansen.json', { cookie });
  toets(`combinatie zonder vooruitblik: 404 zoals een onbekende partij (${wie})`, zonder.status === 404 && onbekend.status === 404 && !lektIets(zonder),
    `status ${zonder.status} naast ${onbekend.status}`);
}
r = await vraag('GET', '/partij-data/proefdorp/dorp-en-belang/kansen.json', { cookie: lid });
toets('combinatie zonder vooruitblik in een andere gemeente: 403', r.status === 403 && !lektIets(r), `status ${r.status}`);
// De schil toont het menu uit /api/ik: de gezamenlijke kaart staat erbij,
// gemerkt als iets wat uit de eigen partij volgt.
r = await vraag('GET', '/api/ik', { cookie: lid });
const erbij = r.json?.toegang?.find((t) => t.partij === 'samen-verder');
toets('/api/ik meldt de gezamenlijke kaart bij een lid van een onderdeel',
  r.json?.toegang?.length === 2 && erbij?.gemeente === 'voorbeeldstad' && erbij?.partijNaam === 'Samen Verder'
  && erbij?.rol === 'partij_lid' && JSON.stringify(erbij?.viaOnderdelen) === '["lokaal-belang"]', JSON.stringify(r.json?.toegang));
r = await vraag('GET', '/api/ik', { cookie: samen });
toets('/api/ik van een lid van de combinatie noemt de onderdelen niet',
  r.json?.toegang?.length === 1 && r.json.toegang[0].partij === 'samen-verder' && !('viaOnderdelen' in r.json.toegang[0]), JSON.stringify(r.json?.toegang));

// ─── 5. omwegen: niets van een ander, wat er ook in het pad staat ────────────
const OMWEGEN = [
  '/partij-data/voorbeeldstad/lokaal-belang/../dorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/lokaal-belang/%2e%2e/dorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/lokaal-belang/..%2fdorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/lokaal-belang/%2e%2e%2fdorpspartij%2fkansen.json',
  '/partij-data/voorbeeldstad/lokaal-belang/kansen.json/../../dorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/lokaal-belang/../../proefdorp/lokaal-belang/kansen.json',
  '/partij-data//voorbeeldstad//dorpspartij//kansen.json',
  '/partij-data/voorbeeldstad/./dorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/dorpspartij/kansen.json?pad=/partij-data/voorbeeldstad/lokaal-belang/kansen.json',
  '/partij-data/voorbeeldstad/dorpspartij/kansen.json#/partij-data/voorbeeldstad/lokaal-belang/kansen.json',
  '/partij-data/voorbeeldstad/dorpspartij%2fkansen.json',
  '/partij-data/voorbeeldstad/lokaal-belang%2f..%2fdorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/lokaal-belang/..%5cdorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/Dorpspartij/kansen.json',
  '/PARTIJ-DATA/voorbeeldstad/dorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/dorpspartij/kansen.json%00',
  '/partij-data/voorbeeldstad/dorpspartij/kansen.json%0d%0aX-Original-Path:%20/partij-data/voorbeeldstad/lokaal-belang/kansen.json',
  '/partij-data/voorbeeldstad/dorpspartij/kansen.json/',
  '/partij-data/voorbeeldstad/dorpspartij/',
  '/partij-data/voorbeeldstad/los.json',
  '/partij-data/voorbeeldstad/lokaal-belang/../los.json',
  '/partij-data/../afgeschermd/gemeenten/voorbeeldstad/dorpspartij/kansen.json',
  '/data/../partij-data/voorbeeldstad/dorpspartij/kansen.json',
  '/data/../../afgeschermd/gemeenten/voorbeeldstad/dorpspartij/kansen.json',
  '/data/%2e%2e/%2e%2e/afgeschermd/gemeenten/voorbeeldstad/dorpspartij/kansen.json',
  '/assets/../../afgeschermd/gemeenten/voorbeeldstad/dorpspartij/kansen.json',
  // Via de gezamenlijke kaart, die dit lid wel mag zien, naar wat het niet mag zien.
  '/partij-data/voorbeeldstad/samen-verder/../dorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/samen-verder/%2e%2e/dorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/samen-verder%2f..%2fdorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/samen-verder/kansen.json/../../dorpspartij/kansen.json',
  '/partij-data/voorbeeldstad/samen-verder/../oud-verbond/kansen.json',
  '/partij-data/voorbeeldstad/samen-verder/%2e%2e/oud-verbond/kansen.json',
  '/partij-data/voorbeeldstad/oud-verbond/kansen.json?partij=samen-verder',
];
for (const pad of OMWEGEN) {
  let a;
  try { a = await vraag('GET', pad, { cookie: lid }); } catch (e) { a = { status: 0, tekst: '', koppen: {} }; }
  toets(`omweg dicht: ${pad}`, !lektIets(a, MERK_EIGEN) && !a.tekst.includes('los-bestand'), `status ${a.status}`);
}
r = await vraag('GET', '/partij-data/voorbeeldstad/lokaal-belang/notities.txt', { cookie: lid });
toets('alleen .json gaat de deur uit, ook bij de eigen partij', r.status === 403 && !r.tekst.includes('geen-json'), `status ${r.status}`);
r = await vraag('GET', '/partij-data/voorbeeldstad/dorpspartij/kansen.json', { cookie: lid, koppen: { 'X-Original-Path': EIGEN } });
toets('een zelf meegestuurde padkop helpt niet', r.status === 403 && !lektIets(r), `status ${r.status}`);
r = await vraag('GET', '/partij-data/voorbeeldstad/dorpspartij/kansen.json', { cookie: lid, koppen: { 'X-Real-IP': '127.0.0.1', 'X-Forwarded-For': '127.0.0.1' } });
toets('zelf meegestuurde adreskoppen helpen niet', r.status === 403 && !lektIets(r));
r = await vraag('POST', EIGEN, { cookie: lid, body: {} });
toets('schrijven naar het campagnedeel kan niet', r.status >= 400 && !lektIets(r), `status ${r.status}`);

// ─── 6. wat afgeschermd is, komt nooit via /data/ ────────────────────────────
// /data/ heeft geen poort. Daar mag dus niets afgeschermds uit komen, ook niet
// voor wie het bestand via /partij-data/ wel mag hebben. Daarom vragen hier
// juist het lid van de eigen partij en de platformbeheerder mee, en telt elk
// merk als lek, ook het eigen.
const VIA_DATA_BESTAAT_NIET = [
  '/data/gemeenten/voorbeeldstad/lokaal-belang/kansen.json',
  '/data/gemeenten/voorbeeldstad/lokaal-belang/planning.json',
  '/data/gemeenten/voorbeeldstad/samen-verder/kansen.json',
  '/data/gemeenten/voorbeeldstad/kansen.json',
  '/data/gemeenten/voorbeeldstad/los.json',
  '/data/afgeschermd/gemeenten/voorbeeldstad/lokaal-belang/kansen.json',
  '/data/partij-data/voorbeeldstad/lokaal-belang/kansen.json',
  '/data/voorbeeldstad/lokaal-belang/kansen.json',
];
// Omwegen vanuit /data/ naar de map ernaast. Paden die nginx terugbrengt tot
// /partij-data/… staan hier niet: die gaan door de poort en staan in deel 5.
const VIA_DATA_OMWEG = [
  '/data/gemeenten/voorbeeldstad/kandidaten/../lokaal-belang/kansen.json',
  '/data/gemeenten/voorbeeldstad/kandidaten/%2e%2e/lokaal-belang/kansen.json',
  '/data//afgeschermd/gemeenten/voorbeeldstad/lokaal-belang/kansen.json',
  '/data/../afgeschermd/gemeenten/voorbeeldstad/lokaal-belang/kansen.json',
  '/data/%2e%2e/afgeschermd/gemeenten/voorbeeldstad/lokaal-belang/kansen.json',
  '/data/..%2fafgeschermd/gemeenten/voorbeeldstad/lokaal-belang/kansen.json',
  '/data/../../afgeschermd/gemeenten/voorbeeldstad/lokaal-belang/kansen.json',
  '/data/gemeenten/../../afgeschermd/gemeenten/voorbeeldstad/lokaal-belang/planning.json',
  '/data/gemeenten/voorbeeldstad/kandidaten/GR2026.json/../../lokaal-belang/kansen.json',
];
const VRAGERS = [['zonder sessie', undefined], ['eigen lid', lid], ['platformbeheerder', beheerder]];
const geenMerk = (a) => !lektIets(a) && !a.tekst.includes('"merk"');
for (const [wie, cookie] of VRAGERS) {
  for (const pad of VIA_DATA_BESTAAT_NIET) {
    const a = await vraag('GET', pad, { cookie });
    toets(`via /data/ bestaat het niet (${wie}): ${pad}`, a.status === 404 && geenMerk(a), `status ${a.status}`);
  }
  for (const pad of VIA_DATA_OMWEG) {
    let a;
    try { a = await vraag('GET', pad, { cookie }); } catch (e) { a = { status: 0, tekst: '', koppen: {} }; }
    toets(`via /data/ geen omweg (${wie}): ${pad}`, geenMerk(a), `status ${a.status}`);
  }
}
// En andersom: wie voor een partij is ingelogd, leest de voorkeurstemmen van
// alle lijsten, niet alleen die van de eigen partij.
r = await vraag('GET', KANDIDATEN, { cookie: ander });
toets('ingelogd voor één partij: de voorkeurstemmen van alle lijsten', r.status === 200 && heeftKandidaat(r) && r.json?.lijsten?.length === 2, `status ${r.status}`);

// ─── 7. beheer: binnen de eigen partij, en verder niet ───────────────────────
r = await vraag('GET', '/api/beheer/gemeenten/voorbeeldstad/mensen', { cookie: lid });
toets('een lid beheert niets', r.status === 403);
r = await vraag('GET', '/api/beheer/gemeenten/voorbeeldstad/mensen', { cookie: ander });
toets('een partijbeheerder ziet alleen leden van de eigen partij', r.status === 200 && !r.tekst.includes('lia@') && !r.tekst.includes('beheer@'), `status ${r.status}`);
r = await vraag('GET', '/api/beheer/gemeenten/proefdorp/mensen', { cookie: ander });
toets('en niets in een andere gemeente', r.status === 403);
r = await vraag('POST', '/api/beheer/gemeenten/voorbeeldstad/mensen', { cookie: ander, body: { email: 'x@voorbeeld.example', naam: 'Iks', partij: 'lokaal-belang', rol: 'partij_lid' } });
toets('een partijbeheerder nodigt niet uit voor een andere partij', r.status === 403);
// Daan beheert de Dorpspartij en ziet daardoor de gezamenlijke kaart; leden
// toelaten bij de combinatie hoort daar niet bij.
r = await vraag('POST', '/api/beheer/gemeenten/voorbeeldstad/mensen', { cookie: ander, body: { email: 'x@voorbeeld.example', naam: 'Iks', partij: 'samen-verder', rol: 'partij_lid' } });
toets('de beheerder van een onderdeel nodigt niet uit voor de combinatie', r.status === 403, `status ${r.status}`);
r = await vraag('GET', '/api/beheer/gemeenten/voorbeeldstad/mensen', { cookie: ander });
toets('en ziet niet wie er aan de combinatie is gekoppeld', r.status === 200 && !r.tekst.includes('sam@'), `status ${r.status}`);
r = await vraag('POST', '/api/beheer/gemeenten/voorbeeldstad/mensen', { cookie: beheerder, body: { email: 'x@voorbeeld.example', naam: 'Iks', partij: 'oud-verbond', rol: 'partij_lid' } });
toets('aan een combinatie zonder vooruitblik koppelt ook de platformbeheerder niemand', r.status === 403, `status ${r.status}`);
r = await vraag('GET', '/api/beheer/gebruikers', { cookie: ander });
toets('alle accounts zijn alleen voor de platformbeheerder', r.status === 403);

// ─── 8. de eisen aan een schrijvend verzoek gelden ook door nginx heen ───────
r = await vraag('POST', '/api/logout', { cookie: breed, body: {}, koppen: { Origin: 'https://kwaad.voorbeeld.example' } });
toets('een verzoek vanaf een andere site wordt geweigerd', r.status === 403, `status ${r.status}`);
r = await vraag('POST', '/api/logout', { cookie: breed, body: {} });
toets('uitloggen', r.status === 200);
r = await vraag('GET', '/partij-data/proefdorp/lokaal-belang/kansen.json', { cookie: breed });
toets('na uitloggen is het oude cookie niets meer waard', r.status === 401 && !lektIets(r), `status ${r.status}`);

// ─── 9. de toegang intrekken werkt meteen ────────────────────────────────────
r = await vraag('GET', '/api/beheer/gemeenten/voorbeeldstad/mensen', { cookie: beheerder });
const koppeling = r.json?.mensen?.find((m) => m.email === 'lia@voorbeeld.example');
r = await vraag('DELETE', `/api/beheer/gemeenten/voorbeeldstad/mensen/${koppeling?.id}`, { cookie: beheerder });
toets('de beheerder trekt de toegang in', r.status === 200, `status ${r.status}`);
r = await vraag('GET', EIGEN, { cookie: lid });
toets('daarna is het bestand meteen dicht, met dezelfde sessie', r.status === 403 && !lektIets(r), `status ${r.status}`);
r = await vraag('GET', SAMEN, { cookie: lid });
toets('en de gezamenlijke kaart die erbij hoorde ook', r.status === 403 && !lektIets(r), `status ${r.status}`);
r = await vraag('GET', SAMEN, { cookie: samen });
toets('wie zelf aan de combinatie is gekoppeld, houdt haar', r.status === 200 && r.json?.merk === MERK_SAMEN, `status ${r.status}`);

// ─── 10. het loginlog, en de rem op inloggen ─────────────────────────────────
const statussen = [];
for (let i = 0; i < 45; i += 1) {
  statussen.push((await vraag('POST', '/api/login', { body: { email: `niemand${i}@voorbeeld.example`, wachtwoord: 'dit klopt vast niet' } })).status);
}
toets('foute inlogpogingen krijgen 401', statussen[0] === 401);
toets('na te veel pogingen komt er een rem (429)', statussen.includes(429), statussen.join(','));
toets('geen enkele foute poging komt binnen', statussen.every((s) => s === 401 || s === 429));
const logboek = `${LOGMAP}/login.log`;
const regels = existsSync(logboek) ? readFileSync(logboek, 'utf8') : '';
toets('inlogpogingen staan in het loginlog', /"POST \/api\/login HTTP\/1\.1" 401 /.test(regels) && /" 429 /.test(regels));
toets('het loginlog bevat alleen inlogverkeer', regels.trim().split('\n').every((regel) => /"(POST|GET) \/api\/(login|setup|toegang|wachtwoord-vergeten)/.test(regel)));
toets('in het loginlog staat geen token of wachtwoord', !regels.includes(beheerToken) && !/wachtwoord=|token=|\?/.test(regels));

// ─── 11. api weg: dicht, en het openbare deel werkt door ─────────────────────
compose('stop', 'api');
r = await vraag('GET', '/partij-data/voorbeeldstad/dorpspartij/kansen.json', { cookie: ander });
toets('api weg: het campagnedeel is dicht (503), ook met een geldige sessie', r.status === 503 && r.json?.fout && !lektIets(r), `status ${r.status}`);
r = await vraag('GET', '/api/ik', { cookie: ander });
toets('api weg: de api-adressen geven 503 als json', r.status === 503 && r.json?.fout, `status ${r.status}`);
r = await vraag('GET', '/');
toets('api weg: de schil werkt door', r.status === 200);
r = await vraag('GET', '/data/index.json');
toets('api weg: de openbare data werkt door', r.status === 200);
r = await vraag('GET', KANDIDATEN);
toets('api weg: de voorkeurstemmen werken door', r.status === 200 && heeftKandidaat(r), `status ${r.status}`);
compose('start', 'api');

console.log(fouten.length
  ? `   ${aantal} controles, ${fouten.length} FOUT`
  : `   ${aantal} controles, 0 fouten`);
process.exit(fouten.length ? 1 : 0);
