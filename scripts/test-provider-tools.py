#!/usr/bin/env python3
"""
E2E tool-calling test harness for the GLM Provider.
Usage: python3 test-provider-tools.py <base_url>   e.g.
  python3 test-provider-tools.py http://localhost:3040/v1
  python3 test-provider-tools.py https://<preview>/api/provider/v1
Reads the key from mini-services/glm-provider/.env — never prints it.
"""
import json
import sys
import urllib.request
import urllib.error
from pathlib import Path

BASE = sys.argv[1].rstrip("/")
KEY = ""
for line in Path("/home/z/my-project/mini-services/glm-provider/.env").read_text().splitlines():
    if line.startswith("PROVIDER_API_KEY="):
        KEY = line.split("=", 1)[1].strip().strip('"').strip("'")

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "read_file",
            "description": "Read a file from the local filesystem",
            "parameters": {
                "type": "object",
                "properties": {"path": {"type": "string", "description": "Absolute file path"}},
                "required": ["path"],
            },
        },
    }
]

results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS" if cond else "FAIL"), "-", name, ("| " + str(detail)[:180] if detail and not cond else ""))


def post(payload, key=KEY, timeout=60):
    req = urllib.request.Request(
        BASE + "/chat/completions",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode() or "{}")


def post_stream(payload, timeout=60):
    req = urllib.request.Request(
        BASE + "/chat/completions",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + KEY},
        method="POST",
    )
    lines = []
    with urllib.request.urlopen(req, timeout=timeout) as r:
        for raw in r:
            s = raw.decode("utf-8", "replace").strip()
            if s:
                lines.append(s)
    return lines


# T1: non-stream tool call
st, r = post({
    "model": "glm-5.3-flash", "stream": False,
    "messages": [{"role": "user", "content": "Call the read_file tool to read /etc/hostname. Do not answer in plain text."}],
    "tools": TOOLS, "tool_choice": "auto",
})
msg = (r.get("choices") or [{}])[0].get("message", {})
tcs = msg.get("tool_calls") or []
args = {}
try:
    args = json.loads(tcs[0]["function"]["arguments"])
except Exception:
    pass
check("T1 status=200", st == 200, st)
check("T1 finish_reason=tool_calls", (r.get("choices") or [{}])[0].get("finish_reason") == "tool_calls", r.get("choices", [{}])[0].get("finish_reason"))
check("T1 tool_call name=read_file", bool(tcs) and tcs[0].get("function", {}).get("name") == "read_file", tcs)
check("T1 arguments parse + path", args.get("path") == "/etc/hostname", args)
check("T1 tool_call id present", bool(tcs) and bool(tcs[0].get("id")), tcs)
check("T1 model rewritten", r.get("model") == "glm-5.3-flash", r.get("model"))
check("T1 served_model exposed", bool(r.get("served_model")), r.get("served_model"))

# T2: multi-turn native transcript (assistant tool_calls + tool result)
TOOL_RESULT = "e2e-hostname-9911"
st, r = post({
    "model": "glm-5.3-flash", "stream": False,
    "messages": [
        {"role": "user", "content": "Call the read_file tool to read /etc/hostname. Do not answer in plain text."},
        {"role": "assistant", "content": None, "tool_calls": [
            {"id": "call_e2e_1", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\":\"/etc/hostname\"}"}}
        ]},
        {"role": "tool", "tool_call_id": "call_e2e_1", "content": TOOL_RESULT},
    ],
    "tools": TOOLS, "tool_choice": "auto",
})
content = (r.get("choices") or [{}])[0].get("message", {}).get("content") or ""
check("T2 status=200 (native transcript accepted)", st == 200, (st, json.dumps(r)[:300]))
check("T2 no sanitizer note in response", "[Note: this assistant message contained tool calls" not in content, content[:200])
check("T2 model actually read the tool result", TOOL_RESULT in content, content[:200])

# T3: streaming with tool calls
lines = post_stream({
    "model": "glm-5.3-flash", "stream": True,
    "messages": [{"role": "user", "content": "Call the read_file tool to read /etc/hostname. Do not answer in plain text."}],
    "tools": TOOLS, "tool_choice": "auto",
})
chunks = []
for l in lines:
    if l.startswith("data: "):
        d = l[6:].strip()
        if d != "[DONE]":
            try:
                chunks.append(json.loads(d))
            except Exception:
                pass
deltas = [c["choices"][0].get("delta", {}) for c in chunks if c.get("choices")]
tool_deltas = [d for d in deltas if d.get("tool_calls")]
finish_reasons = [c["choices"][0].get("finish_reason") for c in chunks if c.get("choices")]
models = {c.get("model") for c in chunks}
check("T3 stream ended with data: [DONE]", lines and lines[-1].strip() == "data: [DONE]", lines[-1:] )
check("T3 streaming tool_call fragment present", bool(tool_deltas), json.dumps(tool_deltas)[:300])
tc0 = tool_deltas[0]["tool_calls"][0] if tool_deltas and tool_deltas[0].get("tool_calls") else {}
check("T3 fragment has function name/id", tc0.get("function", {}).get("name") == "read_file" and bool(tc0.get("id")), tc0)
check("T3 finish_reason=tool_calls seen", "tool_calls" in finish_reasons, finish_reasons)
check("T3 every chunk model=glm-5.3-flash", models == {"glm-5.3-flash"}, models)

# R1: wrong key still rejected
st, r = post({"model": "glm-5.3-flash", "messages": [{"role": "user", "content": "hi"}]}, key="sk-definitely-wrong")
check("R1 wrong key still 401", st == 401 and r.get("error", {}).get("code") == "invalid_api_key", (st, r))

# R2: plain text regression
st, r = post({"model": "glm-5.3-flash", "messages": [{"role": "user", "content": "Reply with exactly: ok"}], "max_tokens": 10})
check("R2 plain text still 200", st == 200 and ((r.get("choices") or [{}])[0].get("message", {}).get("content") or "").strip() != "", (st, json.dumps(r)[:200]))
check("R2 no tools in payload -> no tool_calls", not (r.get("choices") or [{}])[0].get("message", {}).get("tool_calls"), "")

failed = [n for n, ok, _ in results if not ok]
print(f"\n== {len(results) - len(failed)}/{len(results)} passed ==" + (f" FAILED: {failed}" if failed else " ALL GREEN"))
sys.exit(1 if failed else 0)
