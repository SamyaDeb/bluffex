#!/bin/bash
# Builds the player site from a clean copy and publishes only its output to Vercel (project bluffex).
# Usage: publish-web.sh https://<address of the services>
set -euo pipefail
B="$1"; P="$(cd "$(dirname "$0")/.." && pwd)"; T="${TMPDIR:-/tmp}/bluffex-web-stage"
mkdir -p $T/apps/web $T/services $T/.vercel; cd $P
cp package.json pnpm-lock.yaml pnpm-workspace.yaml $T/
rsync -a --delete --exclude node_modules --exclude '.env*' packages fixtures $T/
rsync -a --delete --exclude node_modules --exclude .next --exclude .vercel --exclude '.env*' apps/web $T/apps/
rsync -a --delete --exclude node_modules --exclude '.env*' services $T/
cat > $T/.vercel/project.json <<X
{"projectId":"prj_MXKjt3EW8dFWAbNK23gl1eBQ6bCs","orgId":"team_oZVN35UgsSTvF0jX3PITJZks","projectName":"bluffex","settings":{"framework":"nextjs","rootDirectory":"apps/web","nodeVersion":"24.x","installCommand":"pnpm install --frozen-lockfile --filter web..."}}
X
cd $T; rm -rf .vercel/output apps/web/.next
export HOSTED_BUILD=1 NEXT_PUBLIC_CLUSTER=devnet NEXT_PUBLIC_SITE_URL=https://bluffex.vercel.app NEXT_PUBLIC_FAUCET_URL=$B/faucet NEXT_PUBLIC_SPONSOR_URL=$B/sponsor NEXT_PUBLIC_HEALTH_URL=$B/health NEXT_PUBLIC_PROGRESS_URL=$B/progress NEXT_PUBLIC_MOMENTS_URL=$B/moments NEXT_PUBLIC_MOMENTS_AUTHORITY=77783YTSiXo8qumgzbzPHLyepRsUrfm4xuLXHJ39GuQ8 NEXT_PUBLIC_HOUSE_TABLES=30,31,32
vercel build --prod --yes 2>&1 | tail -25
vercel deploy --prebuilt --prod --yes 2>&1 | grep -E 'https://|rror' | head -5
