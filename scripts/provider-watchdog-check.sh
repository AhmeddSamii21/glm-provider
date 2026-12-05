#!/usr/bin/env bash
# provider-watchdog-check.sh — external safety net (cron / manual).
# Verifies the provider END-TO-END and auto-repairs it when broken:
#   1. /health reachable?          -> if not: start under the supervisor
#   2. real chat completion works? -> if not: restart the process, because a
#      restart always re-reads the platform's fresh /etc/.z-ai-config — this
#      heals the "missing X-Token header" case even if the in-process
#      self-healing layers could not (e.g. the process was killed).
# If .env is missing, it is restored from the sealed blob first.
# Never prints the key. Verdict line only: HEALTHY / REPAIRED / STILL-BROKEN.
set -u
ROOT=/home/z/my-project
LOG=$ROOT/.zscripts/mini-service-glm-provider.log
SUP=$ROOT/.zscripts/mini-service-supervisor.sh
SVC_DIR=$ROOT/mini-services/glm-provider
HEALTH_URL=http://localhost:3040/health
CHAT_URL=http://localhost:3040/v1/chat/completions

read_key() {
    grep '^PROVIDER_API_KEY=' "$SVC_DIR/.env" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"' | tr -d "'"
}

KEY="$(read_key)"
if [ -z "$KEY" ] && [ -f "$ROOT/.zscripts/unseal-provider-key.ts" ]; then
    echo "[$(date '+%m-%d %H:%M:%S')] watchdog-check: .env missing -> unsealing from sealed blob..."
    bun "$ROOT/.zscripts/unseal-provider-key.ts" >/dev/null 2>&1 || true
    KEY="$(read_key)"
fi

is_up() { curl -s -m 5 "$HEALTH_URL" >/dev/null 2>&1; }

start_supervised() {
    nohup bash "$SUP" "$SVC_DIR" >>"$LOG" 2>&1 &
    disown 2>/dev/null || true
}

wait_up() {  # wait up to 120s for /health (boot can take ~1-2 min: bun install + start)
    for _ in $(seq 1 60); do
        is_up && return 0
        sleep 2
    done
    return 1
}

supervisor_running() { pgrep -f "mini-service-supervisor.sh" >/dev/null 2>&1; }

chat_ok() {  # 0 = got a 200 chat completion through the real key
    [ -n "$KEY" ] || return 1
    local st
    # -m 420: the provider itself holds auth-failing requests up to ~5.5 min
    # while it waits out the platform's credential-rotation window — give the
    # request room to complete that ladder instead of timing out at 90s.
    st=$(curl -s -m 420 -o /dev/null -w '%{http_code}' "$CHAT_URL" \
        -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
        -d '{"model":"glm-5.3-flash","messages":[{"role":"user","content":"ping"}],"max_tokens":1,"stream":false}')
    [ "$st" = "200" ]
}

# --- Layer 1: process/health (patient — never race the boot)
if ! is_up; then
    echo "[$(date '+%m-%d %H:%M:%S')] watchdog-check: service down -> waiting up to 120s (boot in progress?)..."
    if ! wait_up; then
        if supervisor_running; then
            echo "[$(date '+%m-%d %H:%M:%S')] watchdog-check: supervisor already running — waiting for it (no duplicate spawn)..."
            wait_up || { echo "STILL-BROKEN: supervisor alive but service never came up (see $LOG)"; exit 1; }
        else
            echo "[$(date '+%m-%d %H:%M:%S')] watchdog-check: no supervisor -> starting provider under supervisor..."
            start_supervised
            wait_up || { echo "STILL-BROKEN: service did not come up after start (see $LOG)"; exit 1; }
        fi
    fi
fi

# --- Layer 2: real end-to-end upstream auth
if chat_ok; then
    echo "HEALTHY: provider up + upstream chat 200 ($(date '+%m-%d %H:%M:%S'))"
    exit 0
fi

echo "[$(date '+%m-%d %H:%M:%S')] watchdog-check: chat failed -> restarting provider (fresh /etc/.z-ai-config read)..."
pkill -f "bun --hot inde[x].ts" 2>/dev/null || true   # service first...
pkill -f "mini-service-supervisor.sh" 2>/dev/null || true  # ...then its keeper (within the 3s restart window)
sleep 2
start_supervised
wait_up || { echo "STILL-BROKEN: no health after auth-restart"; exit 1; }
sleep 3

# The platform may still be minutes away from writing valid credentials
# (observed ~12 min on 2026-11-14). The provider's internal retry ladder
# holds each attempt up to ~5.5 min; give it two full ladders.
if chat_ok; then
    echo "REPAIRED: restart fixed it ($(date '+%m-%d %H:%M:%S'))"
    exit 0
fi
echo "[$(date '+%m-%d %H:%M:%S')] watchdog-check: first post-restart chat failed (rotation window?) -> one more patient attempt..."
if chat_ok; then
    echo "REPAIRED: credentials arrived within the retry window ($(date '+%m-%d %H:%M:%S'))"
    exit 0
fi
echo "STILL-BROKEN: chat still failing after restart + patient retries — needs manual look (see $LOG)"
exit 1
