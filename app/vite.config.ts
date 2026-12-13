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

export default defineConfig({
  plugins: [vue(), openbareData()],
  build: { target: 'es2022', chunkSizeWarningLimit: 700 },
  preview: { port: 4173 },
})
