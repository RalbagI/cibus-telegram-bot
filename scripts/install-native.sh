#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
app="$(pwd -P)"
data="${CIBUS_BOT_DATA:-$HOME/.local/share/cibus-telegram-bot}"
key="${CIBUS_BOT_KEY:-$HOME/.config/cibus-telegram-bot/state.key}"
node_bin="$(command -v node)"
flock_bin="$(command -v flock)"
"$node_bin" -e 'if(+process.versions.node.split(".")[0]<24)process.exit(1)'
command -v systemctl >/dev/null
for prop in "$app" "$data" "$key" "$node_bin" "$flock_bin"; do
  [[ "$prop" = /* && "$prop" != *%* && "$prop" != *\"* && "$prop" != *\\* && "$prop" != *'$'* && "$prop" != *$'\r'* && "$prop" != *$'\n'* ]] ||
    { echo 'Unsupported install path' >&2; exit 1; }
done
mkdir -p "$data" "$HOME/.config/systemd/user"
unit="$HOME/.config/systemd/user/cibus-telegram-bot.service"
( set -o noclobber; cat > "$unit" <<UNIT
[Unit]
Description=Private read-only Cibus Telegram bot
After=network-online.target

[Service]
WorkingDirectory="$app"
Environment="CIBUS_BOT_DATA=$data"
Environment="CIBUS_BOT_KEY=$key"
Environment="CIBUS_BOT_NODE=$node_bin"
Environment="CIBUS_BOT_FLOCK=$flock_bin"
ExecStart=/bin/sh "$app/scripts/run-locked.sh" run
Restart=on-failure
RestartSec=10s
UMask=0077
NoNewPrivileges=yes

[Install]
WantedBy=default.target
UNIT
)
systemctl --user daemon-reload
echo 'Service installed but not started. Run npm run setup before starting it.'
