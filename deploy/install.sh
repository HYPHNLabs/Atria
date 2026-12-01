#!/usr/bin/env bash
# First-time setup of the Atria audit service on an Ubuntu 24.04 ARM64 VM
# (Oracle Cloud Always Free, Ampere A1). Safe to run again.
#   sudo bash deploy/install.sh            (from a checkout, or piped from GitHub)
# It installs Node 22, pnpm and cloudflared from their official apt/npm
# sources, creates the `atria` system user, puts the code in /opt/atria,
# installs the systemd unit and journald limits, and creates
# /etc/atria/server.env from the example if it does not exist yet.
# It does NOT create the tunnel, set secrets or start anything public.
set -euo pipefail

REPO=${ATRIA_REPO:-https://github.com/HYPHNLabs/Atria.git}
REF=${ATRIA_REF:-main}
APP=/opt/atria

[ "$(id -u)" = 0 ] || { echo "Run with sudo." >&2; exit 1; }
[ "$(uname -m)" = aarch64 ] || echo "Note: expected an ARM64 (aarch64) VM, found $(uname -m). Continuing."

echo "== apt packages"
apt-get update -y
apt-get install -y ca-certificates curl git gnupg

echo "== Node.js 22 (NodeSource)"
if ! node --version 2>/dev/null | grep -q '^v22\.'; then
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update -y
  apt-get install -y nodejs
fi
node --version

echo "== pnpm"
PNPM_VERSION=9.12.0
pnpm --version 2>/dev/null | grep -qx "$PNPM_VERSION" || npm install -g "pnpm@$PNPM_VERSION"

echo "== cloudflared (Cloudflare apt repository)"
if ! command -v cloudflared >/dev/null; then
  install -d -m 0755 /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list
  apt-get update -y
  apt-get install -y cloudflared
fi
cloudflared --version

echo "== user and code"
id atria >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin atria
if [ ! -d "$APP/.git" ]; then
  git clone --branch "$REF" "$REPO" "$APP"
fi
chown -R root:root "$APP"
bash "$APP/deploy/update.sh" --no-restart

echo "== config"
install -d -m 0750 -o root -g atria /etc/atria
if [ ! -f /etc/atria/server.env ]; then
  install -m 0640 -o root -g atria "$APP/packages/server/.env.example" /etc/atria/server.env
  echo "Created /etc/atria/server.env from the example. Set TURNSTILE_SECRET_KEY before starting."
fi

echo "== systemd and journald"
install -m 0644 "$APP/deploy/atria-audit.service" /etc/systemd/system/atria-audit.service
install -d -m 0755 /etc/systemd/journald.conf.d
install -m 0644 "$APP/deploy/journald-atria.conf" /etc/systemd/journald.conf.d/atria.conf
systemctl restart systemd-journald
systemctl daemon-reload
systemctl enable atria-audit.service

echo
echo "Installed. Next: edit /etc/atria/server.env, then: sudo systemctl start atria-audit && curl -s localhost:8787/health"
