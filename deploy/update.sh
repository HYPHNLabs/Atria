#!/usr/bin/env bash
# Update the Atria audit service to the latest main (or ATRIA_REF), install
# dependencies, restart and check health. Rolls back if the new version does
# not come up healthy.
#   sudo bash /opt/atria/deploy/update.sh
#   sudo ATRIA_REF=<commit or tag> bash /opt/atria/deploy/update.sh
set -euo pipefail

APP=/opt/atria
REF=${ATRIA_REF:-origin/main}
RESTART=1
[ "${1:-}" = "--no-restart" ] && RESTART=0
[ "$(id -u)" = 0 ] || { echo "Run with sudo." >&2; exit 1; }

cd "$APP"
PREV=$(git rev-parse HEAD)
git fetch --quiet origin
git checkout --quiet --detach "$REF"
NEW=$(git rev-parse HEAD)
echo "== $PREV -> $NEW"

install_deps() {
  # Production dependencies of the server and the engine only. No browsers:
  # the hosted service runs the audit, which does not need one.
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 pnpm install --frozen-lockfile --prod --filter "@atria/server..." --config.confirmModulesPurge=false
}
install_deps

[ "$RESTART" = 1 ] || exit 0

# Unit file changes ship with the code.
install -m 0644 "$APP/deploy/atria-audit.service" /etc/systemd/system/atria-audit.service
systemctl daemon-reload
systemctl restart atria-audit

for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:8787/health >/dev/null 2>&1; then
    echo "== healthy on $NEW"
    curl -s http://127.0.0.1:8787/health; echo
    exit 0
  fi
  sleep 1
done

echo "!! not healthy after update; rolling back to $PREV" >&2
journalctl -u atria-audit -n 30 --no-pager >&2 || true
git checkout --quiet --detach "$PREV"
install_deps
install -m 0644 "$APP/deploy/atria-audit.service" /etc/systemd/system/atria-audit.service
systemctl daemon-reload
systemctl restart atria-audit
exit 1
