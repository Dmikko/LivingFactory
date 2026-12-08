FROM docker:29-cli@sha256:4e60c31615e83523afbb59773b25d055c0da9edcd5f80a4c6a6eebad49de1a25 AS dockercli
FROM node:24.12.0-bookworm-slim@sha256:7326fb2dbdce998edd72140946851be64ef4a643e8715e138ca467e8e9d92c99 AS app
WORKDIR /opt/factory
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY ops/cloud/runtime/ ./ops/cloud/runtime/
RUN npm ci --prefix ops/cloud/runtime --ignore-scripts --no-audit --no-fund
COPY apps/api apps/api
COPY packages/contracts packages/contracts
COPY config config
COPY scripts scripts
COPY ops/cloud ops/cloud
USER node
CMD ["node","scripts/cloud-gateway.mjs"]
FROM app AS staging-core
USER root
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates unzip && rm -rf /var/lib/apt/lists/*
USER node
CMD ["node","scripts/staging-core.mjs"]
FROM app AS core
COPY --from=dockercli /usr/local/bin/docker /usr/local/bin/docker
USER root
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/* && chmod 0555 ops/cloud/run-codex.sh
USER node
CMD ["node","scripts/cloud-core.mjs"]
FROM app AS agent
USER root
RUN apt-get update && apt-get install -y --no-install-recommends git bubblewrap ripgrep ca-certificates && rm -rf /var/lib/apt/lists/*
USER node
ENTRYPOINT ["/opt/factory/node_modules/.bin/codex"]
