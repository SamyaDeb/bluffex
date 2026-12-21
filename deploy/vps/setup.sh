#!/bin/bash
# Installs or updates Bluffex's services on a VPS shared with another app. Run with sudo:
#   sudo bash bluffex-upload/setup.sh
# Everything lives in /opt/bluffex (code) and /var/lib/bluffex (data and keys), and runs as the
# user "bluffex": no login, no sudo, no docker. It opens no port, installs no system package and
# changes nothing of ssh, ufw, docker or any other app. The tunnel dials out.
# Remove: systemctl disable --now bluffex bluffex-tunnel; delete both folders, the two unit
# files and the slice in /etc/systemd/system, and the user.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run this with sudo"; exit 1; }
UP="$(cd "$(dirname "$0")" && pwd)"; OPT=/opt/bluffex; VAR=/var/lib/bluffex; umask 022
NODE=v24.21.0; NODE_SHA=fd8e59d5a511510f6a298afb548f18c7d2b1be404d8b4a27d94fbe49f56cb2d6
CF=2026.12.2; CF_SHA=758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2
. "$UP/settings.env" # ORIGIN, HOUSE_TABLES; optional HIDE_PATHS="-/opt/other-app"
[[ "$ORIGIN" =~ ^https://[a-z0-9.-]+$ && "$HOUSE_TABLES" =~ ^[0-9,]+$ ]] || { echo "bad settings.env"; exit 1; }

echo "1/5 user and folders"
id bluffex >/dev/null 2>&1 || useradd --system --home-dir $VAR --shell /usr/sbin/nologin bluffex
install -d -m 755 $OPT $OPT/bin
install -d -m 700 -o bluffex -g bluffex $VAR $VAR/keys $VAR/data $VAR/data/bots $VAR/cache

echo "2/5 node and cloudflared, by checksum"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
if [ "$($OPT/node/bin/node -v 2>/dev/null || true)" != $NODE ]; then
  curl -fsSL -o "$T/node.tar.xz" https://nodejs.org/dist/$NODE/node-$NODE-linux-x64.tar.xz
  echo "$NODE_SHA  $T/node.tar.xz" | sha256sum -c --quiet
  rm -rf $OPT/node; mkdir $OPT/node; tar -xJf "$T/node.tar.xz" -C $OPT/node --strip-components 1 --no-same-owner
fi
if ! echo "$CF_SHA  $OPT/bin/cloudflared" | sha256sum -c --status 2>/dev/null; then
  curl -fsSL -o "$T/cloudflared" https://github.com/cloudflare/cloudflared/releases/download/$CF/cloudflared-linux-amd64
  echo "$CF_SHA  $T/cloudflared" | sha256sum -c --quiet
  install -m 755 "$T/cloudflared" $OPT/bin/cloudflared
fi

echo "3/5 keys"
# Moved, not copied: the upload folder keeps none. Bot folders are never overwritten.
if [ -d "$UP/keys" ]; then
  for f in "$UP"/keys/*.json; do [ -e "$f" ] && install -m 600 -o bluffex -g bluffex "$f" $VAR/keys/; done
  for b in "$UP"/keys/bots/bot-*; do
    n="$(basename "$b")"; install -d -m 700 -o bluffex -g bluffex "$VAR/data/bots/$n"
    for k in wallet seal; do [ -e "$VAR/data/bots/$n/$k.json" ] || install -m 600 -o bluffex -g bluffex "$b/$k.json" "$VAR/data/bots/$n/"; done
  done
  find "$UP/keys" -type f -exec shred -u {} +; rm -rf "$UP/keys"
fi

echo "4/5 code (as the bluffex user, with limits)"
install -d -m 755 -o bluffex -g bluffex $OPT/next; rm -rf $OPT/next/* 2>/dev/null || true
cp -r "$UP/app/." $OPT/next/; chown -R bluffex:bluffex $OPT/next
systemd-run --quiet --wait --pipe --collect -p User=bluffex -p MemoryMax=2G -p CPUQuota=100% -p NoNewPrivileges=yes -p "InaccessiblePaths=${HIDE_PATHS:-} -/run/docker.sock -/home" \
  -p WorkingDirectory=$OPT/next -E HOME=$VAR/cache -E PATH=$OPT/node/bin:/usr/bin:/bin -E COREPACK_ENABLE_DOWNLOAD_PROMPT=0 -E CI=1 \
  $OPT/node/bin/corepack pnpm install --frozen-lockfile --filter "./services/*" --filter "./packages/*"
chown -R root:root $OPT/next
chmod -R u=rwX,go=rX $OPT/next # the upload is private to its owner

echo "5/5 services"
SANDBOX="User=bluffex
Group=bluffex
Slice=bluffex.slice
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectProc=invisible
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
InaccessiblePaths=${HIDE_PATHS:-} -/run/docker.sock -/run/containerd -/var/lib/docker
IPAddressDeny=10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10"
cat > /etc/systemd/system/bluffex.slice <<X
[Unit]
Description=Limits for everything of Bluffex
[Slice]
MemoryHigh=2560M
MemoryMax=3G
CPUQuota=100%
CPUWeight=20
IOWeight=20
TasksMax=600
X
cat > /etc/systemd/system/bluffex.service <<X
[Unit]
Description=Bluffex services host (devnet)
After=network-online.target
Wants=network-online.target
[Service]
$SANDBOX
WorkingDirectory=$OPT/app/services/relayer
ReadWritePaths=$VAR
Environment=NODE_ENV=production HOME=$VAR/cache PATH=$OPT/node/bin:/usr/bin:/bin
Environment=DATA_DIR=$VAR/data KEYS_DIR=$VAR/keys PORT=18080 PROXY_HOST=127.0.0.1
Environment=HOUSE_TABLES=$HOUSE_TABLES ALLOWED_ORIGIN=$ORIGIN TRUSTED_PROXY_HOPS=${TRUSTED_PROXY_HOPS:-2} LOG_HOPS=${LOG_HOPS:-0}
ExecStart=$OPT/node/bin/node --import tsx src/host.ts
KillMode=mixed
TimeoutStopSec=110
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
X
# A free quick tunnel. Its address changes when this unit restarts, so an update never restarts it.
cat > /etc/systemd/system/bluffex-tunnel.service <<X
[Unit]
Description=Bluffex public address (Cloudflare quick tunnel)
After=network-online.target
Wants=network-online.target
[Service]
$SANDBOX
Environment=HOME=$VAR/cache
ExecStart=$OPT/bin/cloudflared tunnel --no-autoupdate --metrics 127.0.0.1:18081 --url http://127.0.0.1:18080
Restart=always
RestartSec=10
[Install]
WantedBy=multi-user.target
X
systemctl daemon-reload
systemctl stop bluffex 2>/dev/null || true # bots finish their hand first, up to 110 s
rm -rf $OPT/app; mv $OPT/next $OPT/app
systemctl enable --quiet bluffex bluffex-tunnel
systemctl start bluffex bluffex-tunnel
for i in $(seq 1 40); do curl -fs -m 3 http://127.0.0.1:18080/up >/dev/null && break; sleep 2; done
if ! curl -fs -m 3 http://127.0.0.1:18080/up; then echo "NOT RUNNING. Last lines:"; journalctl -u bluffex -n 30 --no-pager -o cat; exit 1; fi
echo; for i in $(seq 1 20); do A="$(curl -fs -m 3 http://127.0.0.1:18081/quicktunnel || true)"; [[ "$A" == *trycloudflare* ]] && break; sleep 2; done
echo "public address: $A"
echo "DONE"
