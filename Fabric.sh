#!/usr/bin/env bash
set -eu
project=$(realpath -- "${1:-$(dirname -- "$0")}")
cd -- "$(dirname -- "$0")"
shopt -s nullglob
node_bin=$(command -v node || true)
if [[ -z "$node_bin" ]] || ! "$node_bin" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(+(a<22||(a===22&&b<18)))'; then
  versions=("$HOME"/.nvm/versions/node/v*/bin/node)
  node_bin=$(printf '%s\n' "${versions[@]}" | sort -V | tail -1)
fi
browser=$(command -v google-chrome || command -v chromium || command -v chromium-browser || true)
if [[ -z "$browser" ]]; then
  browsers=("$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome)
  browser=${browsers[-1]:-}
fi
if [[ ! -x "$node_bin" ]] || ! "$node_bin" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(+(a<22||(a===22&&b<18)))'; then
  echo "Necesitas Node.js 22.18 o superior." >&2
  exit 1
fi
export PATH="$(dirname "$node_bin"):$PATH"
if [[ ! -d packages/cli/node_modules/@fabric/core || ! -x apps/web/node_modules/.bin/vite || ! -f apps/web/dist/index.html ]] ||
   [[ -n $(find apps/web/src -newer apps/web/dist/index.html -print -quit) ]]; then
  echo "Preparando Fabric…"
  if command -v pnpm >/dev/null; then manager=(pnpm)
  else manager=(npm exec --yes --package=pnpm@12.16.1 -- pnpm); fi
  "${manager[@]}" install --frozen-lockfile
  "${manager[@]}" build
fi
if [[ ! -x "$browser" ]]; then
  exec "$node_bin" packages/cli/src/cli.ts open "$project"
fi
# fabric open serves the site and the task board of one project: the folder given here, or this one.
exec 3< <(exec "$node_bin" packages/cli/src/cli.ts open "$project" --no-browser)
app=$!
trap 'kill "$app" 2>/dev/null || true' EXIT
trap 'exit 1' INT TERM
# It prints the address only after it listens. The part after "#" lets this window read the board.
read -r -t 20 ready <&3
[[ "$ready" == "Open "* ]]
"$browser" --no-first-run --no-default-browser-check --disable-background-mode \
  --user-data-dir="${XDG_DATA_HOME:-$HOME/.local/share}/fabric-browser" \
  --app="${ready#Open }"
