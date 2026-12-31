#!/usr/bin/env bash
set -eu
cd -- "$(dirname -- "$0")"
shopt -s nullglob
node_bin=$(command -v node || true)
if [[ -z "$node_bin" ]]; then
  versions=("$HOME"/.nvm/versions/node/v*/bin/node)
  node_bin=${versions[-1]:-}
fi
browser=$(command -v google-chrome || command -v chromium || command -v chromium-browser || true)
if [[ -z "$browser" ]]; then
  browsers=("$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome)
  browser=${browsers[-1]:-}
fi
if [[ ! -x "$node_bin" || ! -x "$browser" ]]; then
  echo "Install Node.js 22.18+ and Chromium or Chrome." >&2
  exit 1
fi
exec 3< <(exec "$node_bin" scripts/serve_site.mjs apps/web/dist --port 4173)
web=$!
exec 4< <(exec "$node_bin" scripts/serve_site.mjs apps/partner --port 4174 --open-as localhost)
partner=$!
trap 'kill "$web" "$partner" 2>/dev/null || true' EXIT
trap 'exit 1' INT TERM
# Each server prints its URL only after binding its own port.
read -r -t 10 web_ready <&3
read -r -t 10 partner_ready <&4
[[ "$web_ready" == "Open "* && "$partner_ready" == "Open "* ]]
"$browser" --no-first-run --no-default-browser-check --disable-background-mode \
  --user-data-dir="${XDG_DATA_HOME:-$HOME/.local/share}/fabric-browser" \
  --app="http://127.0.0.1:4173/?studio"
