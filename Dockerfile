FROM node:26.13.1-bookworm-slim AS build

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN PUPPETEER_SKIP_DOWNLOAD=true npm ci

COPY . .
RUN npm run build \
    && node -e "const Database = require('better-sqlite3'); const db = new Database(':memory:'); db.prepare('SELECT 1').get(); db.close()"

FROM node:26.13.1-bookworm-slim AS runtime

WORKDIR /app

COPY --from=build /app/package*.json ./
COPY --from=build /app/node_modules ./node_modules

ENV PUPPETEER_CACHE_DIR=/opt/puppeteer
RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-noto-core fonts-dejavu-core unzip util-linux \
    && npx puppeteer browsers install chrome --install-deps \
    && chmod -R a+rX,go-w "$PUPPETEER_CACHE_DIR" \
    && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/dist ./dist
COPY --from=build /app/src/assets ./src/assets

FROM runtime AS pdf-check
# Exercise the final filesystem with the private QA identity, independent of the deployment UID.
RUN --network=none --mount=type=bind,source=tests,target=/app/tests \
    setpriv --reuid=501 --regid=20 --clear-groups env HOME=/ node tests/image-pdf.mjs

EXPOSE 3000

CMD ["npm", "start"]
