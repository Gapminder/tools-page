# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json ./
# Upstream does not track a lockfile yet. The resulting image is the release artifact.
RUN --mount=type=cache,target=/root/.npm npm install --no-audit --no-fund --package-lock=false
COPY src ./src
COPY rollup.config.js vizabi-tools.js ./
COPY docker/write-version.mjs /tmp/write-version.mjs
ARG SOURCE_REVISION=working-tree
ARG SOURCE_DIRTY=true
RUN BASE=/ npm run build && node /tmp/write-version.mjs

FROM nginx:1.28-alpine
RUN apk add --no-cache jq
ENV VIZABI_APP=tools-page
COPY docker/default.conf /etc/nginx/conf.d/default.conf
COPY docker/base-rewrite.conf /etc/nginx/vizabi-base-rewrite.conf
COPY --chmod=755 docker/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh
COPY --chmod=755 docker/45-base-path.sh /docker-entrypoint.d/45-base-path.sh
COPY --from=build /app/build /usr/share/nginx/html
RUN mkdir -p /opt/vizabi && cp /usr/share/nginx/html/index.html /opt/vizabi/index.html
EXPOSE 8080
