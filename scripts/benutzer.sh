#!/usr/bin/env bash
# Benutzer von ServicePlan auf dem Server verwalten.
#
#   sudo /opt/serviceplan/scripts/benutzer.sh anlegen <name> [--admin]
#   sudo /opt/serviceplan/scripts/benutzer.sh passwort <name>
#   sudo /opt/serviceplan/scripts/benutzer.sh liste
set -euo pipefail

APP_DIR="/opt/serviceplan"
ENV_FILE="/etc/serviceplan.env"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Bitte mit sudo ausführen."
  exit 1
fi

case "${1:-}" in
  anlegen)  shift; CMD=(user-add "$@") ;;
  passwort) shift; CMD=(user-password "$@") ;;
  liste)    CMD=(user-list) ;;
  *)
    echo "Verwendung:"
    echo "  $0 anlegen <name> [--admin]   Benutzer anlegen"
    echo "  $0 passwort <name>            Passwort neu setzen (meldet alle Geräte ab)"
    echo "  $0 liste                      Benutzer anzeigen"
    exit 1 ;;
esac

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

cd "$APP_DIR"
exec runuser -u serviceplan -- env \
  SERVICEPLAN_API_TOKEN="$SERVICEPLAN_API_TOKEN" \
  "$APP_DIR/venv/bin/flask" --app app "${CMD[@]}"
