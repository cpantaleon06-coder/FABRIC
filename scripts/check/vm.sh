#!/usr/bin/env bash
# Run each site on its own simulated machine: one Docker container per site, so the two
# sites share no files, no process and no host name, as two real hosts would.
#
#   scripts/check/vm.sh up     build apps/web, then start both machines
#   scripts/check/vm.sh down   stop and remove them
#
# web     -> http://127.0.0.1:4173/   (machine fabric-web, sees only apps/web/dist)
# partner -> http://localhost:4174/   (machine fabric-partner, sees only apps/partner)
# Each machine mounts its site read-only, runs as nobody with no Linux capabilities and a
# read-only root, and logs every request (path, Origin, whether an Authorization header or
# cookies came, never their values) to .cache/vm-logs/<site>.jsonl.
# shortcut: the host's own node binary is mounted, so no image is downloaded; use a node image when CI needs it.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
NET=fabric-vm
IMAGE=debian:12-slim
NODE="$(readlink -f "$(command -v node)")"
LOGS="$ROOT/.cache/vm-logs"

machine() { # name site-folder host-port open-as
  docker run -d --name "$1" --network "$NET" --hostname "$1" \
    --read-only --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 \
    --memory 256m --pids-limit 64 \
    -v "$NODE:/usr/local/bin/node:ro" \
    -v "$ROOT/scripts/check/serve_site.mjs:/srv/serve_site.mjs:ro" \
    -v "$2:/srv/site:ro" -v "$LOGS:/logs" \
    -p "127.0.0.1:$3:8080" "$IMAGE" \
    node /srv/serve_site.mjs /srv/site --host 0.0.0.0 --port 8080 --open-as "$4" --log "/logs/$1.jsonl" >/dev/null
}

# Wait until the kernel has given the machines' network interfaces their IPv6 link-local
# addresses, which it does a second or so after they start. Chrome takes every address
# change as a network change and aborts the requests in flight (net::ERR_NETWORK_CHANGED),
# so a page loaded in that window can lose its runtime modules.
settle() {
  command -v ip >/dev/null || { echo "vm.sh: no ip command, so the network is not awaited" >&2; return 0; }
  local bridge="br-$(docker network inspect -f '{{.Id}}' "$NET" | cut -c1-12)" dev ready
  for _ in $(seq 100); do
    ready=1
    for dev in "$bridge" $(ip -o link show master "$bridge" | awk -F': ' '{print $2}' | cut -d@ -f1); do
      [ "$(cat "/proc/sys/net/ipv6/conf/$dev/disable_ipv6" 2>/dev/null || echo 1)" = 1 ] && continue
      ip -6 -o addr show dev "$dev" scope link | grep -v tentative | grep -q fe80 || ready=0
    done
    [ "$ready" = 1 ] && return 0
    sleep 0.1
  done
  echo "vm.sh: the machines' network did not settle in 10 s" >&2
}

case "${1:-}" in
  up)
    "$0" down
    node "$ROOT/scripts/site/runtime.mjs"
    pnpm --dir "$ROOT/apps/web" exec vite build --logLevel warn
    node "$ROOT/scripts/site/runtime.mjs" --check "$ROOT/apps/web/dist/runtime" "$ROOT/apps/partner/runtime"
    mkdir -p "$LOGS" && rm -f "$LOGS"/*.jsonl && chmod 777 "$LOGS"
    docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
    machine fabric-web "$ROOT/apps/web/dist" 4173 127.0.0.1
    machine fabric-partner "$ROOT/apps/partner" 4174 localhost
    for port in 4173 4174; do
      for _ in $(seq 50); do curl -fs -o /dev/null "http://127.0.0.1:$port/agent-manifest.json" && break; sleep 0.1; done
    done
    settle
    docker ps --filter "network=$NET" --format '{{.Names}}  {{.Status}}  {{.Ports}}'
    ;;
  down)
    docker rm -f fabric-web fabric-partner >/dev/null 2>&1 || true
    docker network rm "$NET" >/dev/null 2>&1 || true
    ;;
  *) echo "Usage: scripts/check/vm.sh up|down" >&2; exit 2 ;;
esac
