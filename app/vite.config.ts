import { cpSync, createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type Plugin } from 'vite'

// De data staat buiten de app, in ../data, omdat de pijplijn haar schrijft en
// git haar bewaart. Tijdens het ontwikkelen serveert Vite die map op /data;
// bij het bouwen gaat ze mee naar dist/, zodat dist/ een volledige site is.
// Op de server neemt nginx /data voor zijn rekening en mag deze kopie weg.
const DATAMAP = resolve(__dirname, '../data')
const SOORTEN: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
}

function openbareData(): Plugin {
  return {
    name: 'openbare-data',
    configureServer(server) {
      server.middlewares.use('/data', (verzoek, antwoord, verder) => {
        const pad = normalize(decodeURIComponent((verzoek.url ?? '/').split('?')[0]))
        const bestand = join(DATAMAP, pad)
        // Nooit buiten de datamap, ook niet met ../ in het adres.
        if (!bestand.startsWith(DATAMAP) || !existsSync(bestand) || !statSync(bestand).isFile()) return verder()
        antwoord.setHeader('Content-Type', SOORTEN[extname(bestand)] ?? 'application/octet-stream')
        createReadStream(bestand).pipe(antwoord)
      })
    },
    closeBundle() {
      if (existsSync(DATAMAP)) cpSync(DATAMAP, resolve(__dirname, 'dist/data'), { recursive: true })
    },
  }
}

// ALLEEN bij `npm run dev`: de afgeschermde uitvoer van de pijplijn (de
// kansenkaart per partij) en een proefsessie als beheerder, zodat het
// campagnedeel te ontwikkelen is zonder de server uit deploy/. Er is hier bewust geen closeBundle: wat afgeschermd is
// komt nooit in dist/. Op de server bewaakt nginx /partij-data/ met een vraag
// aan de api, en antwoordt de api zelf op /api/ik.
//
// Inloggen zelf werkt in deze stand niet: de rest van /api/ zegt dat eerlijk.
// Wie de inlogpagina's wil ontwikkelen, start de api uit deploy/api en zet
// VERKIEZINGEN_API op het adres ervan (bijvoorbeeld http://127.0.0.1:3000);
// dan gaat heel /api/ daarheen en vervalt de proefsessie.
const AFGESCHERMD = resolve(__dirname, '../afgeschermd/gemeenten')
const ECHTE_API = process.env.VERKIEZINGEN_API

function proefsessie(): Plugin {
  return {
    name: 'proefsessie',
    apply: 'serve',
    configureServer(server) {
      if (!ECHTE_API) {
        server.middlewares.use('/api/ik', (_verzoek, antwoord) => {
          antwoord.setHeader('Content-Type', 'application/json; charset=utf-8')
          antwoord.end(JSON.stringify({
            ingelogd: true, naam: 'Proefsessie', email: 'proef@voorbeeld.example', beheerder: true, toegang: [],
            beheert: false, herbevestigd: false, factoren: { totp: false, passkeys: 0, backupCodes: 0 },
          }))
        })
        server.middlewares.use('/api', (_verzoek, antwoord) => {
          antwoord.statusCode = 503
          antwoord.setHeader('Content-Type', 'application/json; charset=utf-8')
          antwoord.end(JSON.stringify({ fout: 'Dit is de ontwikkelserver met een proefsessie. Inloggen en het account werken alleen met de api uit deploy/.' }))
        })
      }
      server.middlewares.use('/partij-data', async (verzoek, antwoord, verder) => {
        const pad = normalize(decodeURIComponent((verzoek.url ?? '/').split('?')[0]))
        const bestand = join(AFGESCHERMD, pad)
        if (!bestand.startsWith(AFGESCHERMD) || extname(bestand) !== '.json') return verder()
        const json = (status: number, tekst: string) => {
          antwoord.statusCode = status
          antwoord.setHeader('Content-Type', 'application/json; charset=utf-8')
          antwoord.end(JSON.stringify({ fout: tekst }))
        }
        // Met een echte api doet de ontwikkelserver wat nginx op de server
        // doet: eerst vragen of deze sessie dit bestand mag hebben. Geen
        // antwoord van de api betekent dicht.
        if (ECHTE_API) {
          let oordeel = 503
          try {
            oordeel = (await fetch(`${ECHTE_API}/api/partijcheck`, {
              headers: { cookie: verzoek.headers.cookie ?? '', 'x-original-path': `/partij-data${pad}` },
            })).status
          } catch { /* api onbereikbaar: dicht */ }
          if (oordeel === 401) return json(401, 'niet ingelogd')
          if (oordeel === 403) return json(403, 'geen toegang')
          if (oordeel !== 204) return json(503, 'de inlogdienst is niet bereikbaar')
        }
        if (!existsSync(bestand) || !statSync(bestand).isFile()) return json(404, 'niet gevonden')
        antwoord.setHeader('Content-Type', SOORTEN['.json'])
        createReadStream(bestand).pipe(antwoord)
      })
    },
  }
}

export default defineConfig({
  plugins: [vue(), openbareData(), proefsessie()],
  build: { target: 'es2022', chunkSizeWarningLimit: 700 },
  preview: { port: 4173 },
  server: ECHTE_API ? { proxy: { '/api': { target: ECHTE_API, changeOrigin: false } } } : undefined,
})
