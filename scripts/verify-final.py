#!/usr/bin/env python3
"""
Final verification battery for the security/reliability changes.
Checks (against PUBLIC preview unless noted):
  1. /api/provider/config with NO key        -> NO full key in body (masked + fingerprint only)
  2. /api/provider/config with WRONG key     -> NO full key in body
  3. /api/provider/config with CORRECT key   -> full key returned, unlocked=true, fingerprint matches .env
  4. chat/completions valid key              -> 200
  5. chat/completions invalid key            -> 401 invalid_api_key
  6. streaming (SSE) through public proxy    -> data: [DONE] present, model rewritten
  Never prints the key — only verdicts and fingerprints.
"""
import hashlib
import json
import re
import sys
import urllib.request
import urllib.error

ENV_PATH = "/home/z/my-project/mini-services/glm-provider/.env"
BASE = "https://preview-chat-91914441-0e75-4bb9-82da-ed8f3bd1fa80.space-z.ai"
CONFIG = BASE + "/api/provider/config"
CHAT = BASE + "/api/provider/v1/chat/completions"

results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(f"{'PASS' if cond else 'FAIL'} - {name} {detail}")


def get_key():
    with open(ENV_PATH) as f:
        for line in f:
            m = re.match(r"\s*PROVIDER_API_KEY\s*=\s*(\S+)", line)
            if m:
                return m.group(1).strip()
    raise SystemExit("no key")


def http(url, key=None, method="GET", body=None, raw=False):
    req = urllib.request.Request(url, method=method)
    if key:
        req.add_header("Authorization", f"Bearer {key}")
    data = None
    if body is not None:
        req.add_header("Content-Type", "application/json")
        data = json.dumps(body).encode()
    try:
        with urllib.request.urlopen(req, data=data, timeout=90) as r:
            b = r.read().decode()
            return r.status, (b if raw else json.loads(b))
    except urllib.error.HTTPError as e:
        b = e.read().decode()
        try:
            return e.code, (b if raw else json.loads(b))
        except Exception:
            return e.code, b
    except Exception as e:
        return -1, str(e)


def main():
    key = get_key()
    fp = hashlib.sha256(key.encode()).hexdigest()[:12]

    # --- config gating
    st, cfg = http(CONFIG)
    body_str = json.dumps(cfg)
    check("1. config NO key -> no full key leak", st == 200 and key not in body_str and cfg.get("apiKey") is None)
    check("1a. config NO key -> masked+fp present", isinstance(cfg.get("apiKeyMasked"), str) and cfg.get("keyFingerprint") == fp and cfg.get("unlocked") is False)

    st, cfg2 = http(CONFIG, key="sk-wrong-key-000")
    body_str2 = json.dumps(cfg2)
    check("2. config WRONG key -> no full key leak", st == 200 and key not in body_str2 and cfg2.get("apiKey") is None and cfg2.get("unlocked") is False)

    st, cfg3 = http(CONFIG, key=key)
    check("3. config CORRECT key -> full key + unlocked", st == 200 and cfg3.get("apiKey") == key and cfg3.get("unlocked") is True and cfg3.get("keyFingerprint") == fp)

    # --- chat auth
    body = {"model": "glm-5.3-flash", "messages": [{"role": "user", "content": "Reply with exactly: OK"}], "max_tokens": 10}
    st, r = http(CHAT, key=key, method="POST", body=body)
    check("4. chat valid key -> 200", st == 200 and r.get("model") == "glm-5.3-flash")
    content = (r.get("choices") or [{}])[0].get("message", {}).get("content", "")
    check("4a. chat content non-empty", len(content) > 0)

    st, r = http(CHAT, key="sk-wrong-key-000", method="POST", body=body)
    check("5. chat invalid key -> 401 invalid_api_key", st == 401 and r.get("error", {}).get("code") == "invalid_api_key")

    # --- streaming through public proxy
    req = urllib.request.Request(CHAT, method="POST")
    req.add_header("Authorization", f"Bearer {key}")
    req.add_header("Content-Type", "application/json")
    data = json.dumps({**body, "stream": True, "messages": [{"role": "user", "content": "Count: 1, 2, 3"}], "max_tokens": 30}).encode()
    done, models, n = False, set(), 0
    with urllib.request.urlopen(req, data=data, timeout=90) as resp:
        for raw in resp:
            line = raw.decode().strip()
            if line == "data: [DONE]":
                done = True
            elif line.startswith("data: "):
                d = json.loads(line[6:])
                n += 1
                models.add(d.get("model"))
    check("6. streaming SSE: [DONE] + model rewritten", done and models == {"glm-5.3-flash"} and n > 0, f"chunks={n}")

    fails = [x for x in results if not x[1]]
    print(f"\n== {len(results) - len(fails)}/{len(results)} passed ==")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
