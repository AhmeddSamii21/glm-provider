#!/bin/bash
# Rate-limit recovery monitor for the sandbox LLM quota (upstream internal-api.z.ai)
# Probes every PROBE_INTERVAL seconds for up to MAX_PROBES rounds.
# Writes status lines to rate-limit-monitor.log; stops early on recovery.

cd /home/z/my-project
LOG=/home/z/my-project/scripts/rate-limit-monitor.log
PROBE_INTERVAL=${PROBE_INTERVAL:-90}
MAX_PROBES=${MAX_PROBES:-30}

echo "[$(date +%H:%M:%S)] monitor started (interval=${PROBE_INTERVAL}s, max=${MAX_PROBES})" >> "$LOG"

for i in $(seq 1 "$MAX_PROBES"); do
  R=$(bun -e 'import ZAI from "z-ai-web-dev-sdk"; const z = await ZAI.create(); try { const r = await z.chat.completions.create({messages:[{role:"user",content:"ok"}],max_tokens:3}); console.log("OK"); } catch(e){ console.log(String(e).includes("429") ? "429" : "OTHER:"+String(e).slice(0,80)); }' 2>/dev/null | tail -1)
  echo "[$(date +%H:%M:%S)] probe$i: $R" >> "$LOG"
  if [ "$R" = "OK" ]; then
    echo "[$(date +%H:%M:%S)] RECOVERED — rate limit cleared" >> "$LOG"
    exit 0
  fi
  [ "$i" -lt "$MAX_PROBES" ] && sleep "$PROBE_INTERVAL"
done

echo "[$(date +%H:%M:%S)] monitor finished — still rate-limited after $MAX_PROBES probes" >> "$LOG"
