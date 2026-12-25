# The Aperture server. Compose builds it from the repository root (see compose.yaml).
#
# The server and its packages are plain JavaScript, so one build runs on every processor. That lets a PC build
# the image for a Raspberry Pi without emulating one. A package with compiled parts would break this.
FROM --platform=$BUILDPLATFORM node:24.24.0-alpine3.25 AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
# npm checks the lockfile against every workspace, so it needs the app's manifest too.
COPY apps/desktop/package.json apps/desktop/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/

FROM manifests AS build
RUN npm ci --workspace @aperture/server --ignore-scripts
COPY packages/shared packages/shared
COPY apps/server apps/server
RUN npm run build --workspace @aperture/server

FROM manifests AS packages
RUN npm ci --workspace @aperture/server --omit=dev --ignore-scripts

FROM node:24.24.0-alpine3.25
ENV NODE_ENV=production
WORKDIR /app/apps/server
COPY --from=packages /app /app
COPY --from=build /app/packages/shared/dist /app/packages/shared/dist
COPY --from=build /app/apps/server/dist dist
USER node
EXPOSE 4100
CMD ["node", "dist/main.js"]
