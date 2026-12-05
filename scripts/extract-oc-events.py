#!/usr/bin/env python3
"""Extract tool-call evidence + final text from `opencode run --format json` output."""
import json
import sys

for path in sys.argv[1:]:
    print(f"### {path}")
    tools, final = [], []
    for line in open(path):
        line = line.strip()
        if not line:
            continue
        try:
            e = json.loads(line)
        except Exception:
            continue
        t, p = e.get("type"), e.get("part", {})
        if t == "tool_use":
            st = p.get("state", {}) or {}
            tools.append({
                "tool": p.get("tool"),
                "status": st.get("status"),
                "input": json.dumps(st.get("input"))[:140],
                "output_head": str(st.get("output", ""))[:110].replace("\n", " / "),
            })
        elif t == "text" and (p.get("time") or {}).get("end"):
            txt = (p.get("text") or "").strip()
            if txt:
                final.append(txt)
    for tc in tools:
        print(f"TOOL: {tc['tool']} | status={tc['status']} | input={tc['input']}")
        print(f"      out: {tc['output_head']}")
    print("FINAL:", (final[-1] if final else "(none)")[:220])
    print()
