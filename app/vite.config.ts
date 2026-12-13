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

// ALLEEN bij `npm run dev`: de afgeschermde uitvoer van de pijplijn en een
// proefsessie als beheerder, zodat het partijdeel te ontwikkelen is zonder de
// server uit deploy/. Er is hier bewust geen closeBundle: wat afgeschermd is
// komt nooit in dist/. Op de server bewaakt nginx /partij-data/ met een vraag
// aan de api, en antwoordt de api zelf op /api/ik.
const AFGESCHERMD = resolve(__dirname, '../afgeschermd/gemeenten')

function proefsessie(): Plugin {
  return {
    name: 'proefsessie',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/ik', (_verzoek, antwoord) => {
        antwoord.setHeader('Content-Type', 'application/json; charset=utf-8')
        antwoord.end(JSON.stringify({ ingelogd: true, naam: 'Proefsessie', beheerder: true, toegang: [] }))
      })
      server.middlewares.use('/partij-data', (verzoek, antwoord, verder) => {
        const pad = normalize(decodeURIComponent((verzoek.url ?? '/').split('?')[0]))
        const bestand = join(AFGESCHERMD, pad)
        if (!bestand.startsWith(AFGESCHERMD) || extname(bestand) !== '.json') return verder()
        if (!existsSync(bestand) || !statSync(bestand).isFile()) {
          antwoord.statusCode = 404
          antwoord.setHeader('Content-Type', 'application/json; charset=utf-8')
          return antwoord.end('{"fout":"niet gevonden"}')
        }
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
})
