# De api. Twee stappen: de eerste haalt de afhankelijkheden op, de tweede
# bevat alleen wat draait.
#
# argon2 is een native module met kant-en-klare binaries voor de gangbare
# platforms. Ontbreekt er één (een bijzonder ARM-bord), dan mislukt de eerste
# `npm ci`; alleen dan komt de compiler erbij en bouwt npm hem zelf.
#
# `npm ci` installeert precies wat package-lock.json vastlegt. Een
# afhankelijkheid wijzigen: package.json aanpassen en de lock verversen in
# hetzelfde image, zodat de lock bij dit platform past:
#   docker run --rm -v "$PWD":/app -w /app node:22.23.5-alpine \
#     npm install --package-lock-only --ignore-scripts

FROM node:22.23.5-alpine AS bouw
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev || (apk add --no-cache python3 make g++ && npm ci --omit=dev)

FROM node:22.23.5-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=bouw /app/node_modules ./node_modules
# Alle modules met een jokerteken, zodat een nieuwe .mjs niet stilletjes buiten
# het image valt. Toetsen en toetsdata blijven buiten (.dockerignore).
COPY package.json *.mjs ./
COPY migrations ./migrations
COPY scripts ./scripts
USER node
EXPOSE 3000
CMD ["node", "server.mjs"]
