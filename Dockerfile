# The services host: faucet, sponsor, health, crank backup, bot signer, bots, progress, moments,
# behind one proxy (services/relayer/README.md, "Hosting"). No key is ever in this image.
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages packages
COPY services services
# The pure rules that progress and moments share with the web app; nothing else of it.
COPY apps/web/package.json apps/web/package.json
COPY apps/web/src/game apps/web/src/game
RUN pnpm install --frozen-lockfile --filter "./services/*" --filter "./packages/*"
ENV NODE_ENV=production DATA_DIR=/data KEYS_DIR=/run/bluffex-keys PORT=8080
WORKDIR /app/services/relayer
EXPOSE 8080
CMD ["node", "--import", "tsx", "src/host.ts"]
