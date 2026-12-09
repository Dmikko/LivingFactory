FROM node:24.12.0-bookworm-slim@sha256:7326fb2dbdce998edd72140946851be64ef4a643e8715e138ca467e8e9d92c99 AS node
FROM mcr.microsoft.com/playwright:v1.65.1-noble@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579
COPY --from=node /usr/local/ /usr/local/
WORKDIR /opt/factory
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN node --version && git --version && npm ci --ignore-scripts --no-audit --no-fund
COPY ops/prepare-verification.mjs /opt/factory/prepare-verification.mjs
COPY ops/verify-actions-exam.mjs ops/verify-queue-count.test.mjs /opt/factory/
ENV HOME=/tmp/home CI=1 npm_config_offline=true npm_config_audit=false npm_config_fund=false
USER 1000:1000
