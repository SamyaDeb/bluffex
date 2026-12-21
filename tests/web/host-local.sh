#!/bin/sh
# Runs the whole services host on this machine with the real devnet keys, as a rehearsal of
# hosting: keys arrive as SECRET_ settings, data stays in the game keys folder (host-local).
# Usage: host-local.sh <web origin>   (default http://localhost:3000)
G="$HOME/.config/solana/market-holdem/game"; umask 077; mkdir -p "$G/host-local"
for k in faucet faucet-payer sponsor bot-operator moments-operator; do export "SECRET_$(echo $k | tr a-z- A-Z_)=$(cat "$G/$k.json")"; done
for i in 1 2 3 4 5 6; do export "SECRET_BOT_${i}_WALLET=$(cat "$G/bots/bot-$i/wallet.json")" "SECRET_BOT_${i}_SEAL=$(cat "$G/bots/bot-$i/seal.json")"; done
cd "$(dirname "$0")/../../services/relayer"
DATA_DIR="$G/host-local/data" KEYS_DIR="$G/host-local/keys" HOUSE_TABLES=30,31,32 ALLOWED_ORIGIN="${1:-http://localhost:3000}" TRUSTED_PROXY_HOPS=1 PORT=8080 LOG_HOPS=1 exec node --import tsx src/host.ts
