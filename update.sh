#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/opt/serviceplan"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Bitte mit sudo ausführen: sudo ./update.sh"
  exit 1
fi

if [[ ! -d "$APP_DIR" ]]; then
  echo "$APP_DIR existiert nicht. Bitte zuerst ./setup.sh ausführen."
  exit 1
fi

# Nutzdaten erhalten: instance/ und venv/ werden niemals gelöscht.
rsync -a --delete \
  --exclude 'instance/' \
  --exclude 'venv/' \
  --exclude '.git/' \
  --exclude '__pycache__/' \
  "$SCRIPT_DIR/" "$APP_DIR/"

"$APP_DIR/venv/bin/pip" install -r "$APP_DIR/requirements.txt"

# Eigener Systembenutzer: Die App läuft nie als root.
if ! id -u serviceplan >/dev/null 2>&1; then
  useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin serviceplan
fi
chown -R serviceplan:serviceplan "$APP_DIR/instance"

# systemd-Dienst auf den aktuellen Stand bringen (alte Version wird gesichert).
UNIT_SRC="$APP_DIR/systemd/serviceplan.service"
UNIT_DST="/etc/systemd/system/serviceplan.service"
if [[ -f "$UNIT_SRC" ]] && ! cmp -s "$UNIT_SRC" "$UNIT_DST"; then
  if [[ -f "$UNIT_DST" ]]; then
    cp -a "$UNIT_DST" "$UNIT_DST.bak-$(date +%Y%m%d-%H%M%S)"
    echo "Bisherige Dienst-Datei gesichert unter $UNIT_DST.bak-…"
  fi
  install -m 0644 "$UNIT_SRC" "$UNIT_DST"
  echo "systemd-Dienst aktualisiert."
fi

systemctl daemon-reload
systemctl restart serviceplan.service

echo "ServicePlan wurde aktualisiert."
echo "Benutzer verwalten: sudo $APP_DIR/scripts/benutzer.sh liste | anlegen NAME [--admin] | passwort NAME"
systemctl --no-pager --full status serviceplan.service
