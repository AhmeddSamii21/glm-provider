#!/usr/bin/env python3
"""Prove the 1261 'Prompt exceeds max length' mechanism:
a big prompt + max_tokens=98304 fails, the SAME prompt + small max_tokens passes.
"""
import json, sys, urllib.request

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3040/v1"
KEY_FILE = "/home/z/my-project/mini-services/glm-provider/.env"
key = ""
for line in open(KEY_FILE):
    if line.startswith("PROVIDER_API_KEY="):
        key = line.strip().split("=", 1)[1].strip().strip('"')

def call(max_tokens, label):
    filler = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor " * 3200
    body = json.dumps({
        "model": "glm-5.3-flash",
        "messages": [{"role": "user", "content": filler + "\n\nReply with exactly: OK"}],
        "max_tokens": max_tokens,
        "stream": False,
        "thinking": {"type": "disabled"},
    }).encode()
    req = urllib.request.Request(BASE + "/chat/completions", data=body, headers={
        "Authorization": "Bearer " + key, "Content-Type": "application/json"})
    print(f"-- prompt ~{len(filler)//4}k tokens, max_tokens={max_tokens} ({label})")
    try:
        r = urllib.request.urlopen(req, timeout=90)
        d = json.loads(r.read())
        print(f"   -> HTTP {r.status} OK, completion={d['choices'][0]['message']['content'][:40]!r}")
        return True
    except urllib.error.HTTPError as e:
        print(f"   -> HTTP {e.code}: {e.read().decode()[:160]}")
        return False

call(98304, "clients' current default -> expect 1261 FAIL")
call(4096, "small ceiling -> expect SUCCESS")
