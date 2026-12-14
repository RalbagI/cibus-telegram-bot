#!/bin/sh
set -eu
umask 077
case "${1:-}" in
  setup|doctor|run) ;;
  *) echo 'Expected setup, doctor, or run.' >&2; exit 64 ;;
esac
app=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd -P)
data=${CIBUS_BOT_DATA:-"$HOME/.local/share/cibus-telegram-bot"}
mkdir -p -- "$data"
# --no-fork lets Node receive process-manager/container signals directly.
exec "${CIBUS_BOT_FLOCK:-flock}" --nonblock --no-fork --conflict-exit-code 73 \
  "$data/run.lock" "${CIBUS_BOT_NODE:-node}" "$app/src/cli.mjs" "$@"
