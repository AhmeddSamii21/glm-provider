#!/usr/bin/env python3
"""
Extended provider audit matrix (15 OpenCode compatibility capabilities).
Usage: python3 audit-provider-matrix.py <base_url>
Reads key from mini-services/glm-provider/.env; never prints it.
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

RESULTS = []


def check(name, cond, detail=""):
    RESULTS.append((name, bool(cond)))
    print(("PASS" if cond else "FAIL"), "-", name, ("| " + str(detail)[:200] if detail and not cond else ""))


def post(payload, key=KEY, timeout=90):
    req = urllib.request.Request(
        BASE + "/chat/completions", data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + key}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode() or "{}")


def post_stream(payload, timeout=120):
    req = urllib.request.Request(
        BASE + "/chat/completions", data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + KEY}, method="POST")
    lines = []
    with urllib.request.urlopen(req, timeout=timeout) as r:
        for raw in r:
            s = raw.decode("utf-8", "replace").strip()
            if s:
                lines.append(s)
    return lines


READ_FILE = {"type": "function", "function": {"name": "read_file", "description": "Read a file",
             "parameters": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}}}
TOOLS_RF = [READ_FILE]

# M1: multi-turn text conversation
st, r = post({"model": "glm-5.3-flash", "messages": [
    {"role": "user", "content": "My favorite audit color is TEAL-77. Remember it."},
    {"role": "assistant", "content": "Noted, TEAL-77."},
    {"role": "user", "content": "What is my favorite audit color? Reply with just the color."}], "max_tokens": 20})
c = (r.get("choices") or [{}])[0].get("message", {}).get("content", "")
check("M1 multi-turn text retains context", st == 200 and "TEAL-77" in c, (st, c[:100]))

# M2: single native tool call
st, r = post({"model": "glm-5.3-flash", "messages": [
    {"role": "user", "content": "Call the read_file tool on /etc/hostname. No plain text."}],
    "tools": TOOLS_RF, "tool_choice": "auto"})
msg = (r.get("choices") or [{}])[0].get("message", {})
tcs = msg.get("tool_calls") or []
check("M2 native tool_call returned", st == 200 and tcs and tcs[0]["function"]["name"] == "read_file", (st, json.dumps(tcs)[:150]))
check("M2 finish_reason=tool_calls", (r.get("choices") or [{}])[0].get("finish_reason") == "tool_calls")

# M3a: multiple tool calls in ONE response (parallel)
st, r = post({"model": "glm-5.3-flash", "messages": [
    {"role": "user", "content": "Call the read_file tool TWICE in one response: once on /etc/hostname and once on /etc/hosts."}],
    "tools": TOOLS_RF, "tool_choice": "auto", "parallel_tool_calls": True})
msg = (r.get("choices") or [{}])[0].get("message", {})
tcs = msg.get("tool_calls") or []
names = [t.get("function", {}).get("name") for t in tcs]
check("M3a parallel tool calls (>=2 in one response)", st == 200 and len(tcs) >= 2 and all(n == "read_file" for n in names), (st, len(tcs), names))
check("M3a ids unique", len({t.get("id") for t in tcs}) == len(tcs), [t.get("id") for t in tcs])

# M3b: multi-call HISTORY preservation (2 tool_calls + 2 tool results)
st, r = post({"model": "glm-5.3-flash", "messages": [
    {"role": "user", "content": "Read /etc/hostname and /etc/hosts with read_file."},
    {"role": "assistant", "content": None, "tool_calls": [
        {"id": "call_a1", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\":\"/etc/hostname\"}"}},
        {"id": "call_b2", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\":\"/etc/hosts\"}"}},
    ]},
    {"role": "tool", "tool_call_id": "call_a1", "content": "host-A-one"},
    {"role": "tool", "tool_call_id": "call_b2", "content": "host-B-two"},
], "tools": TOOLS_RF})
c = (r.get("choices") or [{}])[0].get("message", {}).get("content", "")
check("M3b history with 2 tool_calls + 2 results preserved", st == 200 and "host-A-one" in c and "host-B-two" in c and "[Note:" not in c, (st, c[:150]))

# M4: single tool loop continuation
st, r = post({"model": "glm-5.3-flash", "messages": [
    {"role": "user", "content": "Call read_file on /etc/hostname."},
    {"role": "assistant", "content": None, "tool_calls": [
        {"id": "call_c3", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\":\"/etc/hostname\"}"}}]},
    {"role": "tool", "tool_call_id": "call_c3", "content": "loop-hostname-42"},
], "tools": TOOLS_RF})
c = (r.get("choices") or [{}])[0].get("message", {}).get("content", "")
check("M4 tool result feeds continuation", st == 200 and "loop-hostname-42" in c, (st, c[:120]))

# M10: TWO consecutive rounds (call -> result -> call -> result -> answer)
st, r = post({"model": "glm-5.3-flash", "messages": [
    {"role": "user", "content": "First read /etc/hostname, then /etc/hosts, using read_file twice, one at a time."},
    {"role": "assistant", "content": None, "tool_calls": [
        {"id": "call_r1", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\":\"/etc/hostname\"}"}}]},
    {"role": "tool", "tool_call_id": "call_r1", "content": "round-one-host"},
    {"role": "assistant", "content": None, "tool_calls": [
        {"id": "call_r2", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\":\"/etc/hosts\"}"}}]},
    {"role": "tool", "tool_call_id": "call_r2", "content": "round-two-hosts-entry"},
], "tools": TOOLS_RF})
c = (r.get("choices") or [{}])[0].get("message", {}).get("content", "")
check("M10 two consecutive tool rounds", st == 200 and "round-one-host" in c and "round-two-hosts-entry" in c, (st, c[:150]))

# M11: tool ERROR result handled gracefully
st, r = post({"model": "glm-5.3-flash", "messages": [
    {"role": "user", "content": "Read /nope/missing.txt with read_file."},
    {"role": "assistant", "content": None, "tool_calls": [
        {"id": "call_e1", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\":\"/nope/missing.txt\"}"}}]},
    {"role": "tool", "tool_call_id": "call_e1", "content": "ERROR: file not found: /nope/missing.txt"},
], "tools": TOOLS_RF})
c = (r.get("choices") or [{}])[0].get("message", {}).get("content", "")
check("M11 tool error result -> graceful 200 text", st == 200 and "[Note:" not in c and ("not found" in c or "missing" in c or "error" in c.lower()), (st, c[:150]))

# M12: long tool output (~12KB) with buried marker
big = "".join(f"log line {i}: padding padding padding padding\n" for i in range(240))
big_lines = big.split("\n")
big_lines[120] = "The secret marker is AUDIT-MARKER-9f3a hidden in the middle."
big = "\n".join(big_lines)
try:
    st, r = post({"model": "glm-5.3-flash", "messages": [
        {"role": "user", "content": "Read the big log with read_file."},
        {"role": "assistant", "content": None, "tool_calls": [
            {"id": "call_l1", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\":\"/var/log/big.log\"}"}}]},
        {"role": "tool", "tool_call_id": "call_l1", "content": big},
        {"role": "user", "content": "What is the secret marker in that file? Reply with just the marker token."},
    ], "tools": TOOLS_RF}, timeout=180)
    c = (r.get("choices") or [{}])[0].get("message", {}).get("content", "")
    check("M12 ~12KB tool output preserved (marker found)", st == 200 and "AUDIT-MARKER-9f3a" in c, (st, len(big), c[:120]))
except Exception as e:
    check("M12 ~12KB tool output preserved (marker found)", False, f"exception: {e}")

# M6-M9 stand-in: OpenCode-shaped real tool schema set traverses the provider
OC_TOOLS = [
    {"type": "function", "function": {"name": "read", "description": "Read a file", "parameters": {"type": "object", "properties": {"filePath": {"type": "string"}, "startLine": {"type": "number"}}, "required": ["filePath"], "additionalProperties": False}}},
    {"type": "function", "function": {"name": "bash", "description": "Run a shell command", "parameters": {"type": "object", "properties": {"command": {"type": "string"}, "timeout": {"type": "number"}}, "required": ["command"], "additionalProperties": False}}},
    {"type": "function", "function": {"name": "glob", "description": "Find files", "parameters": {"type": "object", "properties": {"pattern": {"type": "string"}, "path": {"type": "string"}}, "required": ["pattern"], "additionalProperties": False}}},
    {"type": "function", "function": {"name": "edit", "description": "Edit a file", "parameters": {"type": "object", "properties": {"filePath": {"type": "string"}, "oldString": {"type": "string"}, "newString": {"type": "string"}}, "required": ["filePath", "oldString", "newString"], "additionalProperties": False}}},
]
st, r = post({"model": "glm-5.3-flash", "messages": [
    {"role": "user", "content": "Use the bash tool to run: echo oc-schema-ok"}], "tools": OC_TOOLS, "tool_choice": "auto"})
msg = (r.get("choices") or [{}])[0].get("message", {})
tcs = msg.get("tool_calls") or []
check("M6-9 OpenCode-shaped tool schemas pass through", st == 200 and tcs and tcs[0].get("function", {}).get("name") == "bash", (st, json.dumps(tcs)[:150]))

# M5: streaming tool call, fragment accumulation (long args)
try:
    st_lines = post_stream({"model": "glm-5.3-flash", "stream": True, "messages": [
        {"role": "user", "content": "Use the write_file tool to create /tmp/audit-out.txt with 120 numbered audit lines."}],
        "tools": [{"type": "function", "function": {"name": "write_file", "description": "Write a file",
                   "parameters": {"type": "object", "properties": {"filePath": {"type": "string"}, "content": {"type": "string"}}, "required": ["filePath", "content"]}}}],
        "tool_choice": "auto"}, timeout=180)
except Exception as e:
    st_lines = []
    check("M5 stream: request completed", False, f"exception: {e}")
chunks, models = [], set()
for l in st_lines:
    if l.startswith("data: "):
        d = l[6:].strip()
        if d != "[DONE]":
            try:
                c2 = json.loads(d)
                chunks.append(c2)
                models.add(c2.get("model"))
            except Exception:
                pass
frags = {}
finish = None
for c2 in chunks:
    for ch in c2.get("choices", []):
        d = ch.get("delta", {})
        for tcd in d.get("tool_calls", []) or []:
            idx = tcd.get("index", 0)
            f = frags.setdefault(idx, {"id": None, "name": "", "args": ""})
            if tcd.get("id"):
                f["id"] = tcd["id"]
            if tcd.get("function", {}).get("name"):
                f["name"] += tcd["function"]["name"]
            if tcd.get("function", {}).get("arguments"):
                f["args"] += tcd["function"]["arguments"]
        if ch.get("finish_reason"):
            finish = ch["finish_reason"]
f0 = next(iter(frags.values()), None)
ok_args = False
if f0:
    try:
        json.loads(f0["args"])
        ok_args = True
    except Exception:
        ok_args = False
check("M5 stream: tool_call fragments accumulate to valid JSON", bool(f0) and f0["name"] == "write_file" and ok_args, f0)
check("M5 stream: finish_reason=tool_calls + [DONE]", finish == "tool_calls" and st_lines[-1].strip() == "data: [DONE]", (finish, st_lines[-1:]))
check("M5 stream: all chunks model-rewritten", models == {"glm-5.3-flash"}, models)

# M13: plain chat regression (no tools)
st, r = post({"model": "glm-5.3-flash", "messages": [{"role": "user", "content": "Reply with exactly: chat-ok"}], "max_tokens": 10})
c = (r.get("choices") or [{}])[0].get("message", {}).get("content", "")
check("M13 plain chat intact", st == 200 and "chat-ok" in c, (st, c[:80]))

# M14: auth regression
st_bad, r_bad = post({"model": "glm-5.3-flash", "messages": [{"role": "user", "content": "hi"}]}, key="sk-invalid-probe")
check("M14 invalid key still 401", st_bad == 401 and r_bad.get("error", {}).get("code") == "invalid_api_key", st_bad)

# M15: token-limit behavior
st, r = post({"model": "glm-5.3-flash", "messages": [{"role": "user", "content": "Say ok"}], "max_tokens": 128000})
check("M15 max_tokens=128000 clamped+accepted", st == 200, st)
st, r = post({"model": "glm-5.3-flash", "messages": [{"role": "user", "content": "Count 1 to 5"}], "max_tokens": 30})
check("M15 small max_tokens honored", st == 200 and ((r.get("choices") or [{}])[0].get("message", {}).get("content") or "") != "", st)

# malformed body regression
req = urllib.request.Request(BASE + "/chat/completions", data=b"{not json",
                             headers={"Content-Type": "application/json", "Authorization": "Bearer " + KEY}, method="POST")
try:
    with urllib.request.urlopen(req, timeout=30) as resp:
        st_mal = resp.status
except urllib.error.HTTPError as e:
    st_mal = e.code
check("malformed JSON body -> 400", st_mal == 400, st_mal)

failed = [n for n, ok in RESULTS if not ok]
print(f"\n== {len(RESULTS) - len(failed)}/{len(RESULTS)} passed ==" + (f" FAILED: {failed}" if failed else " ALL GREEN"))
sys.exit(1 if failed else 0)
