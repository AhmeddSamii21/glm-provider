#!/usr/bin/env bash
# Persistence audit battery. Never prints the key — fingerprints/verdicts only.
set -u
cd /home/z/my-project
ROOT=/home/z/my-project
PROV=$ROOT/mini-services/glm-provider
ENVF=$PROV/.env
SEALED=$PROV/key.sealed
UNSEAL=$ROOT/.zscripts/unseal-provider-key.ts
FP() { python3 -c "
import hashlib,sys
key=None
for line in open('$ENVF'):
    if line.startswith('PROVIDER_API_KEY='): key=line.split('=',1)[1].strip()
print(hashlib.sha256(key.encode()).hexdigest()[:12] if key else 'NONE')"; }

echo "=== A. Idempotency: unseal twice ==="
out1=$(bun "$UNSEAL" 2>&1); r1=$?
out2=$(bun "$UNSEAL" 2>&1); r2=$?
echo "run1 exit=$r1 : $out1"
echo "run2 exit=$r2 : $out2"
fpA=$(FP)
[ "$r1" = 0 ] && [ "$r2" = 0 ] && echo "$out2" | rg -q "already present" && echo "A PASS (idempotent, fp=$fpA)" || echo "A FAIL"

echo "=== B. Tampered blob -> fail-safe (env untouched) ==="
fp_before=$(FP)
cp "$SEALED" /tmp/key.sealed.bak
python3 - <<'EOF'
import json
p='/home/z/my-project/mini-services/glm-provider/key.sealed'
d=json.load(open(p))
ct=bytearray(__import__('base64').b64decode(d['ct']))
ct[0]^=0xFF
d['ct']=__import__('base64').b64encode(bytes(ct)).decode()
json.dump(d,open(p,'w'))
EOF
outB=$(bun "$UNSEAL" 2>&1); rB=$?
fp_after=$(FP)
echo "tampered exit=$rB : $outB"
[ "$rB" = 1 ] && [ "$fp_before" = "$fp_after" ] && echo "B PASS (refused, env untouched fp=$fp_after)" || echo "B FAIL (exit=$rB fp_before=$fp_before fp_after=$fp_after)"
cp /tmp/key.sealed.bak "$SEALED" && rm /tmp/key.sealed.bak && echo "(blob restored)"

echo "=== C. Missing blob -> fail-safe ==="
mv "$SEALED" /tmp/key.sealed.mv
outC=$(bun "$UNSEAL" 2>&1); rC=$?
echo "missing-blob exit=$rC : $outC"
[ "$rC" = 1 ] && echo "C PASS" || echo "C FAIL"
mv /tmp/key.sealed.mv "$SEALED" && echo "(blob restored)"

echo "=== D. Production-path launch: compiled-style cwd=project root ==="
pkill -f "bun --hot index.ts" 2>/dev/null; pkill -f "bun run dev" 2>/dev/null; sleep 2
cd "$ROOT" && (bun "$PROV/index.ts" > /tmp/prod-launch.log 2>&1 &)
sleep 3
if ss -tlnp 2>/dev/null | rg -q 3040; then
  code=$(python3 -c "
import json,urllib.request,re
key=None
for line in open('$ENVF'):
    if line.startswith('PROVIDER_API_KEY='): key=line.split('=',1)[1].strip()
b=json.dumps({'model':'glm-5.3-flash','messages':[{'role':'user','content':'say OK'}],'max_tokens':5}).encode()
r=urllib.request.Request('http://localhost:3040/v1/chat/completions',data=b,method='POST')
r.add_header('Authorization','Bearer '+key)
print(urllib.request.urlopen(r,timeout=60).status)
")
  echo "prod-launch chat http=$code"
  [ "$code" = 200 ] && echo "D PASS (cwd-independent key load works)" || echo "D FAIL"
else
  echo "D FAIL — not listening"; cat /tmp/prod-launch.log | rg -v "sk-" | head -3
fi
pkill -f "glm-provider/index.ts" 2>/dev/null; sleep 1

echo "=== E. Full recovery: delete .env -> unseal (boot path) -> start -> verify ==="
fp_E_before=$(FP)
rm "$ENVF"
[ ! -f "$ENVF" ] && echo ".env deleted (was fp=$fp_E_before)"
outE=$(bun "$UNSEAL" 2>&1); rE=$?
fp_E_after=$(FP)
echo "unseal exit=$rE : $outE"
[ "$rE" = 0 ] && [ "$fp_E_before" = "$fp_E_after" ] && echo "E1 PASS (restored same key)" || { echo "E1 FAIL"; exit 1; }

cd "$PROV" && (bun run dev > provider.log 2>&1 &)
sleep 3
ss -tlnp 2>/dev/null | rg -q 3040 && echo "E2 PASS (listening)" || { echo "E2 FAIL — not listening"; rg -v "sk-" provider.log | head -3; }
echo "=== battery done ==="
