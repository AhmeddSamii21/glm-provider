#!/usr/bin/env python3
"""
Restore mini-services/glm-provider/.env from the key recorded in worklog.md.
NEVER prints the key — only lengths and sha256 fingerprints.

Steps:
 1. Extract PROVIDER_API_KEY value from worklog.md (pattern: sk-... followed by ' -> mini-services/glm-provider/.env')
 2. Verify sha256 fingerprint prefix matches the known-good one from the last working session.
 3. Write .env with chmod 600 (atomic write).
 4. Print status + fingerprints only.
"""
import hashlib
import os
import re
import sys

WORKLOG = "/home/z/my-project/worklog.md"
ENV_PATH = "/home/z/my-project/mini-services/glm-provider/.env"
EXPECTED_SHA12 = "4daa3a418e77"  # fingerprint recorded during the last WORKING session


def fp(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()[:12]


def main() -> int:
    with open(WORKLOG, "r", encoding="utf-8") as f:
        content = f.read()

    # Key looks like: sk-<43 chars> and appears on the line that says it was written to the .env
    candidates = set(re.findall(r"(sk-[A-Za-z0-9]{20,80})", content))
    if not candidates:
        print("FAIL: no sk- token found in worklog.md")
        return 1

    match = [c for c in candidates if fp(c) == EXPECTED_SHA12]
    if not match:
        print(f"FAIL: found {len(candidates)} candidate key(s) but none matches expected fingerprint {EXPECTED_SHA12}")
        for c in candidates:
            print(f"  candidate len={len(c)} sha12={fp(c)}")
        return 1

    key = match[0]
    print(f"OK: key recovered from worklog.md len={len(key)} sha12={fp(key)} (matches working-session fingerprint)")

    env_line = f"PROVIDER_API_KEY={key}\n"
    tmp = ENV_PATH + ".tmp"
    os.makedirs(os.path.dirname(ENV_PATH), exist_ok=True)
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(env_line)
    os.chmod(tmp, 0o600)
    os.replace(tmp, ENV_PATH)
    print(f"OK: wrote {ENV_PATH} (mode 600, size={os.path.getsize(ENV_PATH)} bytes)")

    # Post-write verification: re-read and compare fingerprint
    with open(ENV_PATH, "r", encoding="utf-8") as f:
        first_line = f.readline().strip()
    name, _, val = first_line.partition("=")
    if name != "PROVIDER_API_KEY" or fp(val) != EXPECTED_SHA12:
        print("FAIL: post-write verification mismatch")
        return 1
    print("OK: post-write verification passed — .env value fingerprint matches working session")
    return 0


if __name__ == "__main__":
    sys.exit(main())
