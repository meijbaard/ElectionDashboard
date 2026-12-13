# Bouwt de schil (app/) en zet het resultaat in het volume waar nginx uit
# serveert. De container draait één keer per `docker compose up --build`:
# kopiëren en klaar.
#
# De bouwcontext is de hoofdmap van de repo; .dockerignore daar houdt de
# afgeschermde uitvoer en de bronbestanden buiten elk image.

FROM node:22.23.5-alpine AS bouw
WORKDIR /bouw
ENV NODE_OPTIONS=--max-old-space-size=1024
COPY app/package.json app/package-lock.json ./
RUN npm ci
COPY app/ ./
# De openbare data gaat hier niet mee: op de server levert nginx /data/ uit
# de map van de pijplijn (vite.config.ts kopieert alleen als ../data bestaat).
RUN npm run build

FROM alpine:3.24.4
COPY --from=bouw /bouw/dist /dist
# Eerst leegmaken: oude bestanden met een hash in de naam blijven anders voor
# altijd in het volume staan.
CMD ["sh", "-c", "rm -rf /uit/* && cp -r /dist/. /uit/ && echo 'schil bijgewerkt'"]
