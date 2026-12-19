#!/usr/bin/env bash
# Behavioural check that docker/Caddyfile never forwards a connection-upgrade
# request to the API upstream.
#
# Runs Caddy against the REAL Caddyfile (only its listen address and upstream
# ports are rewritten) with a small stand-in upstream in place of the API that
# reports which request headers it received. Asserts that a request carrying
# `Upgrade` (and `Connection: Upgrade`) reaches the API without an `Upgrade`
# header, on every route that proxies to it, and that an ordinary request
# still reaches it.
#
# Uses a local `caddy` binary if there is one, else the caddy:2 image (set
# PROBE_USE_DOCKER=1 to force the image). The image runs with host networking
# so it can reach the stand-in upstream; the Caddyfile is copied in with
# `docker cp`, like the sibling probes.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
PORT=${PROBE_PORT:-18500}
UP_PORT=${PROBE_UPSTREAM_PORT:-18501}
DEAD_PORT=${PROBE_DEAD_PORT:-18502}  # nothing may listen here

WORK=$(mktemp -d)
CONTAINER=""
PID=""
UPPID=""
cleanup() {
  if [ -n "$PID" ]; then kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; fi
  if [ -n "$UPPID" ]; then kill "$UPPID" 2>/dev/null || true; wait "$UPPID" 2>/dev/null || true; fi
  [ -n "$CONTAINER" ] && docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

for p in "$UP_PORT" "$DEAD_PORT"; do
  if curl -s -o /dev/null "http://127.0.0.1:${p}/"; then
    echo "FAIL: something is listening on ${p}; set PROBE_UPSTREAM_PORT / PROBE_DEAD_PORT" >&2
    exit 1
  fi
done

# Stand-in API: answers with the names of the request headers it received.
cat > "$WORK/upstream.py" <<'PY'
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

class H(BaseHTTPRequestHandler):
    def do_GET(self):
        body = ("HEADERS:" + ",".join(k.lower() for k in self.headers.keys()) + ":END"
                + "XFF:" + "|".join(self.headers.get_all("X-Forwarded-For") or []) + ":XFFEND").encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    do_POST = do_GET
    def log_message(self, *a):
        pass

HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
PY
python3 "$WORK/upstream.py" "$UP_PORT" &
UPPID=$!

sed -e "s/^:8080 {/:${PORT} {/" -e "s/}:8090\b/}:${DEAD_PORT}/g" -e "s/}:8000\b/}:${UP_PORT}/g" \
  "$ROOT/docker/Caddyfile" > "$WORK/Caddyfile"
if ! grep -q "^:${PORT} {" "$WORK/Caddyfile" \
  || grep -qE "\}:(8090|8000)\b" "$WORK/Caddyfile"; then
  echo "FAIL: could not rewrite the Caddyfile's listen address and upstream ports" >&2
  exit 1
fi

ENV_VARS=(
  "ADMIN_ALLOWLIST=203.0.113.0/24"
  "POCKETBASE_HOST=127.0.0.1"
  "API_HOST=127.0.0.1"
  "ALLOWED_ORIGINS_REGEX=example\\.invalid"
)

if [ "${PROBE_USE_DOCKER:-0}" != 1 ] && command -v caddy >/dev/null 2>&1; then
  env "${ENV_VARS[@]}" caddy run --config "$WORK/Caddyfile" --adapter caddyfile >"$WORK/caddy.log" 2>&1 &
  PID=$!
else
  DOCKER_ENV=()
  for kv in "${ENV_VARS[@]}"; do DOCKER_ENV+=(-e "$kv"); done
  CONTAINER=$(docker create --network host "${DOCKER_ENV[@]}" caddy:2)
  docker cp "$WORK/Caddyfile" "$CONTAINER:/etc/caddy/Caddyfile"
  docker start "$CONTAINER" >/dev/null
fi

for _ in $(seq 1 30); do
  if curl -s -o /dev/null "http://127.0.0.1:${PORT}/health"; then break; fi
  sleep 1
done
if ! curl -s -o /dev/null "http://127.0.0.1:${PORT}/health"; then
  echo "FAIL: Caddy did not come up" >&2
  [ -f "$WORK/caddy.log" ] && cat "$WORK/caddy.log" >&2
  [ -n "$CONTAINER" ] && docker logs "$CONTAINER" >&2
  exit 1
fi

failures=0
# check <label> <path> <with-upgrade: yes|no>
check() {
  local label=$1 path=$2 upgrade=$3 body
  if [ "$upgrade" = yes ]; then
    body=$(curl -s --max-time 10 -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
      -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
      "http://127.0.0.1:${PORT}${path}" || true)
  else
    body=$(curl -s --max-time 10 "http://127.0.0.1:${PORT}${path}" || true)
  fi
  if [[ "$body" != HEADERS:*:END* ]]; then
    echo "FAIL: $label ($path) did not reach the API upstream: '$body'"
    failures=$((failures + 1))
  elif [ "$upgrade" = yes ] && [[ ",${body#HEADERS:}" == *,upgrade[,:]* ]]; then
    echo "FAIL: $label ($path) forwarded an Upgrade header to the API"
    failures=$((failures + 1))
  else
    echo "ok:   $label ($path)"
  fi
}

check "plain request" /api/anything no
check "upgrade request" /api/anything yes
check "upgrade request" /health yes
check "upgrade request, nested path" /api/some/nested/path yes

# check_xff <label> <expected upstream X-Forwarded-For> <curl header args...>
# The API must receive exactly ONE X-Forwarded-For: the address Caddy resolved
# as the client. A client-sent value is replaced, never appended to.
check_xff() {
  local label=$1 want=$2 body got
  shift 2
  body=$(curl -s --max-time 10 "$@" "http://127.0.0.1:${PORT}/api/anything" || true)
  got=${body#*XFF:}
  got=${got%:XFFEND}
  if [[ "$body" != *XFF:*:XFFEND ]] || [ "$got" != "$want" ]; then
    echo "FAIL: $label: API saw X-Forwarded-For '$got', wanted '$want'"
    failures=$((failures + 1))
  else
    echo "ok:   $label (X-Forwarded-For '$got')"
  fi
}

check_xff "no client header: the peer itself" "127.0.0.1"
check_xff "client-sent X-Forwarded-For is replaced, not appended" "198.51.100.9" \
  -H 'X-Forwarded-For: 198.51.100.9, 10.0.0.1'
check_xff "CF-Connecting-IP wins over a forged X-Forwarded-For" "198.51.100.77" \
  -H 'CF-Connecting-IP: 198.51.100.77' -H 'X-Forwarded-For: 203.0.113.1'
check_xff "two X-Forwarded-For headers collapse to one" "198.51.100.9" \
  -H 'X-Forwarded-For: 198.51.100.9' -H 'X-Forwarded-For: 203.0.113.1'

if [ "$failures" -gt 0 ]; then
  echo "$failures API upgrade check(s) failed"
  exit 1
fi
echo "API upstream never receives an Upgrade header, and gets one resolved X-Forwarded-For"
