#!/usr/bin/env bash
# One-command Termux setup for the StudyPlanner transcript helper.
#
#   bash /sdcard/Download/StudyPlanner/scripts/termux_transcript_setup.sh
#
# What it does:
#   1. installs yt-dlp if missing
#   2. starts scripts/transcript_server.py on 127.0.0.1:8765 with a fresh secret
#   3. opens a public tunnel (cloudflared) and shows you the URL
#   4. if you paste a Vercel token, sets TRANSCRIPT_SERVICE_URL/KEY in Vercel
#
# Stop everything later with:
#   pkill -f transcript_server.py; pkill -f "cloudflared tunnel"
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1
PORT=8765

echo "==> StudyPlanner transcript helper setup"
echo "Repo: $ROOT"

# --- 1. yt-dlp -------------------------------------------------------------
if ! python3 -c "import yt_dlp" >/dev/null 2>&1; then
  echo "==> Installing yt-dlp..."
  pip install --quiet yt-dlp || pip install yt-dlp
fi
python3 -c "import yt_dlp; print('yt-dlp', yt_dlp.version.__version__)"

# --- 2. secret + server ----------------------------------------------------
SECRET_FILE="$HOME/.transcript_server_secret"
if [ -f "$SECRET_FILE" ]; then
  SECRET="$(cat "$SECRET_FILE")"
  echo "==> Reusing saved secret from $SECRET_FILE"
else
  SECRET="$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  printf '%s' "$SECRET" > "$SECRET_FILE"
  chmod 600 "$SECRET_FILE" 2>/dev/null || true
  echo "==> Generated a new secret (saved to $SECRET_FILE)"
fi

pkill -f transcript_server.py 2>/dev/null || true
pkill -f "cloudflared tunnel" 2>/dev/null || true
sleep 1

TRANSCRIPT_SECRET="$SECRET" nohup python3 scripts/transcript_server.py > "$HOME/transcript_server.log" 2>&1 &
echo "==> Server starting (pid $!)..."

ok=""
for _ in $(seq 1 15); do
  if curl -s "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
if [ -z "$ok" ]; then
  echo "ERROR: transcript server did not start. Log:"
  tail -20 "$HOME/transcript_server.log"
  exit 1
fi
echo "==> Server is up on http://127.0.0.1:$PORT"

# --- 3. tunnel -------------------------------------------------------------
if ! command -v cloudflared >/dev/null 2>&1; then
  echo "==> Installing cloudflared..."
  if command -v pkg >/dev/null 2>&1; then
    timeout 180 pkg install -y cloudflared >/dev/null 2>&1 || true
  fi
  if ! command -v cloudflared >/dev/null 2>&1; then
    BIN="${PREFIX:-$HOME}/bin/cloudflared"
    mkdir -p "$(dirname "$BIN")"
    echo "==> Downloading cloudflared binary..."
    curl -fsSL -o "$BIN" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64" \
      && chmod +x "$BIN" || true
    export PATH="$(dirname "$BIN"):$PATH"
  fi
fi

TUNNEL_URL=""

# Preferred: Tailscale Funnel -> permanent URL that survives restarts.
# One-time phone setup (login in browser):
#   pkg install tailscale
#   mkdir -p ~/.tailscale
#   nohup tailscaled --tun=userspace-networking --state=$HOME/.tailscale/tailscaled.state --socket=$HOME/.tailscale/tailscaled.sock > ~/tailscaled.log 2>&1 &
#   tailscale --socket=$HOME/.tailscale/tailscaled.sock up --hostname=studyplanner
# Tailscale is not in Termux repos: fetch the official static binary once.
if ! command -v tailscale >/dev/null 2>&1; then
  for d in "$HOME"/tailscale_*_arm64; do
    [ -d "$d" ] && export PATH="$d:$PATH" && break
  done
fi
if ! command -v tailscale >/dev/null 2>&1; then
  echo "==> Downloading Tailscale (arm64)..."
  ( cd "$HOME" \
    && curl -fsSL -o ts.tgz "https://pkgs.tailscale.com/stable/tailscale_1.106.6_arm64.tgz" \
    && tar xzf ts.tgz \
    && rm -f ts.tgz ) || true
  for d in "$HOME"/tailscale_*_arm64; do
    [ -d "$d" ] && export PATH="$d:$PATH" && break
  done
fi

TS_CMD=""
if command -v tailscale >/dev/null 2>&1; then
  for sock in "$HOME/.tailscale/tailscaled.sock" /var/run/tailscale/tailscaled.sock; do
    [ -S "$sock" ] && TS_CMD="tailscale --socket=$sock" && break
  done
  [ -z "$TS_CMD" ] && TS_CMD="tailscale"
  if $TS_CMD status >/dev/null 2>&1; then
    echo "==> Using Tailscale Funnel (permanent URL)..."
    $TS_CMD funnel --bg $PORT >/dev/null 2>&1 || true
    DNS="$($TS_CMD status --json 2>/dev/null | python3 -c "import json,sys; d=json.load(sys.stdin); print((d.get('Self') or {}).get('DNSName') or '')" 2>/dev/null)"
    [ -n "$DNS" ] && TUNNEL_URL="https://${DNS%/}"
  fi
fi

# Named tunnel (permanent URL) if ~/.cloudflared/config.yml routes a hostname here.
NAMED_HOST=""
if [ -f "$HOME/.cloudflared/config.yml" ]; then
  NAMED_HOST="$(grep -E '^[[:space:]]*- hostname:' "$HOME/.cloudflared/config.yml" | head -1 | sed 's/.*hostname:[[:space:]]*//')"
fi
if [ -z "$TUNNEL_URL" ] && [ -n "$NAMED_HOST" ] && command -v cloudflared >/dev/null 2>&1; then
  nohup cloudflared tunnel --config "$HOME/.cloudflared/config.yml" run > "$HOME/transcript_tunnel.log" 2>&1 &
  echo "==> Named tunnel starting..."
  TUNNEL_URL="https://$NAMED_HOST"
fi

if [ -z "$TUNNEL_URL" ] && command -v cloudflared >/dev/null 2>&1; then
  nohup cloudflared tunnel --url "http://127.0.0.1:$PORT" > "$HOME/transcript_tunnel.log" 2>&1 &
  echo "==> Tunnel starting..."
  for _ in $(seq 1 40); do
    TUNNEL_URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$HOME/transcript_tunnel.log" 2>/dev/null | head -1)"
    [ -n "$TUNNEL_URL" ] && break
    sleep 2
  done
else
  echo "WARNING: cloudflared not found. Install it with: pkg install cloudflared"
  echo "         then run: cloudflared tunnel --url http://127.0.0.1:$PORT"
fi

# --- 4. vercel env (optional, needs a token) -------------------------------
say_done() {
  echo
  echo "================ DONE ================"
  if [ -n "$TUNNEL_URL" ]; then
    echo "TRANSCRIPT_SERVICE_URL=$TUNNEL_URL"
    echo "TRANSCRIPT_SERVICE_KEY=$SECRET"
  fi
  echo "Keep this Termux session running while you generate notes."
  echo "Stop later:  pkill -f transcript_server.py; pkill -f 'cloudflared tunnel'"
}

if [ -n "$TUNNEL_URL" ]; then
  printf '\nPaste a Vercel token to auto-configure StudyPlanner (or press Enter to skip): '
  read -r VTOKEN || VTOKEN=""
  if [ -n "$VTOKEN" ]; then
    TRANSCRIPT_SERVICE_URL="$TUNNEL_URL" TRANSCRIPT_SERVICE_KEY="$SECRET" VERCEL_TOKEN="$VTOKEN" ROOT="$ROOT" python3 - <<'PYEOF'
import json, os, urllib.request

root = os.environ.get("ROOT", ".")
proj = json.load(open(os.path.join(root, ".vercel/project.json")))
pid, team = proj["projectId"], proj["orgId"]
tok = os.environ["VERCEL_TOKEN"]
base = "https://api.vercel.com"

def req(method, path, body=None):
    r = urllib.request.Request(
        base + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(r, timeout=30) as resp:
        return json.loads(resp.read() or b"{}")

envs = req("GET", f"/v9/projects/{pid}/env?teamId={team}&decrypt=false").get("envs", [])

def upsert(key, value):
    for e in envs:
        if e.get("key") == key:
            req("PATCH", f"/v9/projects/{pid}/env/{e['id']}?teamId={team}",
                {"value": value, "target": ["production"], "type": "encrypted"})
            return "updated"
    req("POST", f"/v9/projects/{pid}/env?teamId={team}",
        {"key": key, "value": value, "type": "encrypted", "target": ["production"]})
    return "created"

url = os.environ["TRANSCRIPT_SERVICE_URL"]
key = os.environ["TRANSCRIPT_SERVICE_KEY"]
print("TRANSCRIPT_SERVICE_URL:", upsert("TRANSCRIPT_SERVICE_URL", url))
print("TRANSCRIPT_SERVICE_KEY:", upsert("TRANSCRIPT_SERVICE_KEY", key))
print("Vercel env vars set. Now redeploy: Vercel dashboard -> Deployments -> ... -> Redeploy")
PYEOF
  fi
fi

# Auto-register this tunnel URL with the backend (no manual Vercel edits needed).
if [ -n "$TUNNEL_URL" ]; then
  REG_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 -X POST \
    "https://study-planner-sepia.vercel.app/api/courses/transcript/register" \
    -H 'Content-Type: application/json' -H "X-Register-Key: $SECRET" \
    -d "{\"url\":\"$TUNNEL_URL\"}" || true)"
  echo "==> Registered tunnel URL with StudyPlanner (HTTP $REG_CODE)"
fi

say_done
