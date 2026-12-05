#!/usr/bin/env python3
"""
Verify provider key agreement across three sources WITHOUT printing any key:
  A. mini-services/glm-provider/.env
  B. GET /api/provider/config  (UI key source, Next.js proxy -> public URL)
  C. POST /v1/chat/completions behavior with the key (200 = accepted)
Only lengths and sha256 prefixes are printed.
"""
import hashlib
import json
import re
import sys
import urllib.request
import urllib.error

ENV_PATH = "/home/z/my-project/mini-services/glm-provider/.env"
LOCAL = "http://localhost:3040"
PUBLIC = "https://preview-chat-91914441-0e75-4bb9-82da-ed8f3bd1fa80.space-z.ai/api/provider/v1"
CONFIG_URL = "https://preview-chat-91914441-0e75-4bb9-82da-ed8f3bd1fa80.space-z.ai/api/provider/config"
EXPECTED_SHA12 = "4daa3a418e77"


def fp(v: str) -> str:
    return hashlib.sha256(v.encode()).hexdigest()[:12]


def read_env_key() -> str | None:
    try:
        with open(ENV_PATH) as f:
            for line in f:
                m = re.match(r"\s*PROVIDER_API_KEY\s*=\s*(\S+)\s*", line)
                if m:
                    return m.group(1).strip().strip('"').strip("'")
    except Exception as e:
        print(f"A. .env read error: {e}")
    return None


def http_json(url: str, key: str | None = None, method: str = "GET", body: dict | None = None):
    req = urllib.request.Request(url, method=method)
    if key:
        req.add_header("Authorization", f"Bearer {key}")
    data = None
    if body is not None:
        req.add_header("Content-Type", "application/json")
        data = json.dumps(body).encode()
    try:
        with urllib.request.urlopen(req, data=data, timeout=60) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode())
        except Exception:
            return e.code, {}


def main() -> int:
    ok = True

    # A. .env
    env_key = read_env_key()
    if env_key:
        print(f"A. .env                : present len={len(env_key)} sha12={fp(env_key)}")
    else:
        print("A. .env                : MISSING")
        ok = False

    # B. UI config endpoint (public)
    status, cfg = http_json(CONFIG_URL)
    ui_key = cfg.get("apiKey") if isinstance(cfg, dict) else None
    if ui_key:
        print(f"B. UI /config (public) : present len={len(ui_key)} sha12={fp(ui_key)} http={status}")
    else:
        print(f"B. UI /config (public) : apiKey=null http={status} error={cfg.get('error') if isinstance(cfg, dict) else cfg}")
        ok = False

    # agreement
    if env_key and ui_key:
        same = (fp(env_key) == fp(ui_key))
        print(f"   agreement A==B      : {'YES' if same else 'NO — MISMATCH'}")
        ok = ok and same
    else:
        print("   agreement A==B      : cannot compare (missing source)")

    # C. behavior — local
    if env_key:
        s_ok, _ = http_json(LOCAL + "/v1/chat/completions", key=env_key, method="POST",
                            body={"model": "glm-5.3-flash", "messages": [{"role": "user", "content": "ping"}], "max_tokens": 5})
        s_bad, e_bad = http_json(LOCAL + "/v1/chat/completions", key="sk-invalid-key-000", method="POST",
                                 body={"model": "glm-5.3-flash", "messages": [{"role": "user", "content": "ping"}]})
        print(f"C1. local  valid key   : http={s_ok} (expect 200)")
        print(f"C2. local  invalid key : http={s_bad} code={e_bad.get('error', {}).get('code') if isinstance(e_bad, dict) else '?'} (expect 401 invalid_api_key)")
        ok = ok and s_ok == 200 and s_bad == 401

        # D. behavior — public endpoint
        p_ok, body_ok = http_json(PUBLIC + "/chat/completions", key=env_key, method="POST",
                                  body={"model": "glm-5.3-flash", "messages": [{"role": "user", "content": "Reply with exactly: OK"}], "max_tokens": 10})
        served = body_ok.get("model", "?") if isinstance(body_ok, dict) else "?"
        p_bad, e_pub = http_json(PUBLIC + "/chat/completions", key="sk-invalid-key-000", method="POST",
                                 body={"model": "glm-5.3-flash", "messages": [{"role": "user", "content": "ping"}]})
        print(f"D1. public valid key   : http={p_ok} model={served} (expect 200 glm-5.3-flash)")
        print(f"D2. public invalid key : http={p_bad} (expect 401)")
        ok = ok and p_ok == 200 and p_bad == 401

    print("RESULT:", "ALL CHECKS PASSED" if ok else "CHECKS FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
