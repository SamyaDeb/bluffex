#!/bin/sh
# Copies only what the services image needs into a folder.
# An allowlist, so nothing else of the project (notes, .env) ever leaves this machine.
set -e
cd "$(dirname "$0")/../.."; out="$1"; mkdir -p "$out/apps/web/src"
cp package.json pnpm-lock.yaml pnpm-workspace.yaml Dockerfile .dockerignore "$out/"
rsync -a --delete --exclude node_modules --exclude test --exclude '.env*' packages services "$out/"
cp apps/web/package.json "$out/apps/web/"; rsync -a --delete apps/web/src/game "$out/apps/web/src/"
