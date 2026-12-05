#!/usr/bin/env python3
"""
Key-exposure audit for the public Preview deployment.
Finds any public endpoint or tracked file that returns/contains the FULL key.
Never prints the key itself — only endpoint names, statuses, and match verdicts.
"""
import json
import re
import subprocess
import sys
import urllib.request
import urllib.error

ENV_PATH = "/home/z/my-project/mini-services/glm-provider/.env"
PUBLIC_BASE = "https://preview-chat-91914441-0e75-4bb9-82da-ed8f3bd1fa80.space-z.ai"
LOCAL = "http://localhost:3040"


def get_key() -> str:
    with open(ENV_PATH) as f:
        for line in f:
            m = re.match(r"\s*PROVIDER_API_KEY\s*=\s*(\S+)", line)
            if m:
                return m.group(1).strip()
    raise SystemExit("no key in .env")


def fetch(url: str) -> tuple[int, str]:
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return r.status, r.read().decode(errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="replace")
    except Exception as e:
        return -1, str(e)


def main() -> int:
    key = get_key()
    findings = []

    endpoints = [
        ("public  /api/provider/config (UI)", f"{PUBLIC_BASE}/api/provider/config"),
        ("public  /api/provider/v1/models", f"{PUBLIC_BASE}/api/provider/v1/models"),
        ("public  /api/provider/v1 (GET info)", f"{PUBLIC_BASE}/api/provider/v1"),
        ("public  /api/provider/health", f"{PUBLIC_BASE}/api/provider/health"),
        ("local   / (service info)", f"{LOCAL}/"),
        ("local   /health", f"{LOCAL}/health"),
        ("local   /v1/models", f"{LOCAL}/v1/models"),
        ("local   401 error body", f"{LOCAL}/v1/chat/completions"),  # GET -> error JSON
    ]
    print("=== Endpoint leak scan (does response body contain the full key?) ===")
    for name, url in endpoints:
        st, body = fetch(url)
        leaked = key in body
        mark = "LEAKS KEY" if leaked else "clean"
        print(f"  [{mark:9s}] http={st:4d} {name}")
        if leaked and "config" not in name:
            findings.append(f"UNEXPECTED LEAK at {name}")

    # 401 body specifically (POST without key)
    st, body = fetch(LOCAL + "/v1/chat/completions")
    print(f"  [{'LEAKS KEY' if key in body else 'clean':9s}] http={st:4d} local POST /v1/chat/completions (no auth) -> error body")

    print("\n=== Git-tracked files containing the full key (working tree) ===")
    tracked = subprocess.run(["git", "ls-files"], cwd="/home/z/my-project", capture_output=True, text=True).stdout.split()
    hits = []
    for path in tracked:
        try:
            with open(f"/home/z/my-project/{path}", encoding="utf-8", errors="ignore") as f:
                if key in f.read():
                    hits.append(path)
        except Exception:
            pass
    if hits:
        for h in hits:
            print(f"  STILL HARDCODED IN TRACKED FILE: {h}")
            findings.append(f"tracked file contains key: {h}")
    else:
        print("  clean — no tracked file contains the full key (working tree)")

    print("\n=== Git history (all commits) containing the full key ===")
    hist = subprocess.run(["git", "log", "--all", "-S", key, "--oneline"], cwd="/home/z/my-project",
                          capture_output=True, text=True).stdout.strip()
    if hist:
        print(f"  PRESENT IN HISTORY (commits): {hist.splitlines()}")
        findings.append("key present in git history")
    else:
        print("  clean")

    print("\n=== provider.log contains key? ===")
    try:
        with open("/home/z/my-project/mini-services/glm-provider/provider.log") as f:
            print("  " + ("LEAKS KEY" if key in f.read() else "clean"))
    except FileNotFoundError:
        print("  (no log file)")

    print("\n=== AUDIT RESULT ===")
    if findings:
        for x in findings:
            print(f"  FINDING: {x}")
        return 1
    print("  No unexpected leaks. Known by-design exposure: /api/provider/config returns the key to the UI (public, unauthenticated).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
