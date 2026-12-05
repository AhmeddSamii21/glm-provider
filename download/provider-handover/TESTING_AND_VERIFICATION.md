# TESTING_AND_VERIFICATION.md
> Document 7 of 9 · Actual testing history and current status, with evidence and explicit gaps.
> Dates refer to the project timeline (2026-10-27 → 2026-11-05). "Public" = via the preview URL.

---

## 1. Test inventory and status

### 1.1 Tool-calling protocol suite — `scripts/test-provider-tools.py` (18 checks)

Runs against any base URL (`http://localhost:3040/v1` or the public `…/api/provider/v1`).
**Status: PASSED 18/18** on both endpoints (recorded worklog Tasks 9/10/11; suite checks listed
below are the code's actual assertions).

| ID | Checks | What it proves |
|----|--------|----------------|
| T1 (7) | status 200 · `finish_reason="tool_calls"` · `function.name=="read_file"` · arguments JSON-parses to `{"path":"/etc/hostname"}` · `id` present · `model=="glm-5.3-flash"` · `served_model` exposed | single native tool call, model rewrite |
| T2 (3) | 200 on **native transcript** (assistant tool_calls + tool result) · no sanitizer-note text in output · **model actually used the tool result** (marker string echoed) | multi-turn native preservation |
| T3 (5) | stream ends `data: [DONE]` · streaming tool_call fragments present · fragment carries `function.name` + `id` · `finish_reason="tool_calls"` seen · **every** chunk `model=="glm-5.3-flash"` | streaming tool calls |
| R1 (1) | wrong key → 401 `invalid_api_key` | auth regression guard |
| R2 (2) | plain chat 200 + non-empty text · no tools in request → no `tool_calls` in response | plain-text regression guard |

**Known flake:** T2's third check ("model actually read the tool result") depends on the model's
phrasing; recorded once as flaky, **re-run green** each time (worklog Task 9). Treat 17/18 +
green re-run as acceptable.

### 1.2 Security/streaming battery — `scripts/verify-final.py` (8 checks, PUBLIC URL)

**Status: PASSED 8/8** (worklog Task 10; re-run green after audit recovery, Task 11).
1. config, no key → **no full key in body** ✔  1a. masked + fingerprint present ✔
2. config, wrong key → no leak ✔  3. config, correct key → full key + `unlocked:true` + fingerprint match ✔
4. chat valid key → 200, model rewritten ✔  4a. content non-empty ✔
5. chat invalid key → 401 `invalid_api_key` ✔
6. SSE through public proxy → `data: [DONE]` + all chunks model-rewritten ✔

### 1.3 Persistence audit battery — `scripts/audit-persistence.sh` (5 tests)

**Status: ALL PASS** (worklog Task 11). A idempotency · B tampered-blob fail-safe (env untouched)
· C missing-blob fail-safe · D production-path launch from project root (**caught the
cwd-dependence bug → fixed in commit `e291b7c`**) · E full recovery (delete `.env` → unseal →
start → same fingerprint).

### 1.4 OpenCode compatibility matrix — `scripts/audit-provider-matrix.py` (15 capabilities)

Covers M1 multi-turn context · M2 native tool_call + finish_reason · M3a parallel calls (≥2,
unique ids) · M3b 2-calls-2-results history · M4 tool-result continuation · M5 streaming tool
fragments accumulate to valid JSON · M6-9 OpenCode-shaped schemas · M10 consecutive tool rounds ·
M11 tool-error grace · M12 ~12KB tool output · M13 plain chat · M14 invalid key 401 · M15
max_tokens clamp (128000 accepted) + small max_tokens honored.
**Status: script committed and maintained; a full green 20/20 run is NOT recorded in the worklog.**
The overlapping capabilities (M2/M4/M5/M13/M14/M15) are independently proven by 1.1/1.2; the
rest (M3a/M3b/M10/M11/M12) are implemented-verified-by-code but **NOT INDEPENDENTLY VERIFIED** in
any archived run. Budget ~10 min to run it during migration.

### 1.5 Real OpenCode end-to-end

- Harnesses committed: `scripts/opencode-e2e/opencode.json` (local), `opencode-e2e-public/…`
  (public), `scripts/extract-oc-events.py` (parses `opencode run --format json`).
- Worklog Task 9 records: "OpenCode-style streaming + native tool call via public proxy: 200,
  tool_call fragments, [DONE]" — i.e. protocol-level OpenCode-shaped requests verified.
- **The user's own daily OpenCode usage against the public endpoint since 2026-10-28 is the
  strongest live evidence** (it surfaced the 401 regression within hours).
- An archived, per-tool transcript of OpenCode's built-in Read/Glob/Bash/Write/Edit through the
  provider: **NOT RETAINED** → mark as verified-in-practice, not reproducibly archived.

### 1.6 UI/browser verification (worklog Task 6-7-8, via browser automation)

PASSED: RTL Arabic render with Cairo font, 0 console errors, no hydration errors · status badge
green "connected" · playground real token streaming + usage/TTFT badges + stop button + thinking
switch · dark mode toggle · **390px viewport with no horizontal scroll** · copy buttons + toasts ·
sticky footer. Fixed during verification: lucide `Tokens` icon → `Coins`; Tailwind v4 `@apply`
custom class → inlined CSS.

### 1.7 Protocol/infra checks (curl, worklog Tasks 2-3, 6-7-8)

PASSED: GET `/` info · GET `/health` · GET `/v1/models` unauthenticated · OPTIONS 204 · 401
without/wrong key (direct AND proxied) · clamp log `max_tokens 128000 -> 98304` · model
normalization (`GLM-5.3-FLASH` → `glm-5.3-flash`) · SSE through proxy with `[DONE]` · 502
`provider_unreachable` when service stopped · `sanitizeMessages` E2E (6→4 messages, legacy
`function` role downgraded, string `max_completion_tokens` accepted).

## 2. Current live status (checked 2026-11-05)

| Check | Result |
|-------|--------|
| `GET /health` (local :3040) | 200 |
| chat completion via :3040 with correct key | **200** ("OK") — the 10-29 upstream rate-limit episode is over |
| `.env` fingerprint | `4daa3a418e77` (unchanged since creation — zero rotations) |
| boot-recovery after 11-05 re-provision | automatic, successful |
| `git status` | clean (all provider work committed at `7f1d43c`) |

## 3. Failures encountered and their fixes (historical record)

| Symptom | Root cause | Fix |
|---------|-----------|-----|
| **All requests 401** (2026-10-29) | re-provision wiped gitignored `.env`; boot restarted service keyless; old code logged `[fatal]` but kept serving with `API_KEY=""` | same-key restore + **fail-fast `exit(1)`** + sealed-blob persistence (commit `1a6b1f9`) |
| **Keyless launch from project root** (audit D fail) | `loadApiKey()` only looked in service-relative paths | 3-path cwd-independent resolution (commit `e291b7c`) |
| Upstream error `1210` on `max_tokens:128000` | backend hard limit 98304 | clamp in `buildPayload` |
| "stream requested but not supported" | `stream` flag not copied into payload (classic bug) | explicit `stream: body?.stream === true` |
| Model string mismatch in responses | backend serves account's own model | rewrite + `served_model` transparency |
| T2 suite flake | model phrasing stochasticity in "did you use the result" check | re-run protocol; documented as acceptable |
| Upstream 429 storm (2026-10-29 ≥10 min) | platform account quota — **direct SDK calls also 429'd in 26 ms** (proved provider-innocence) | wait for window; monitor script `rate-limit-monitor.sh`; no code change (provider already retries once after 1.2 s) |
| worklog contained 2 plaintext key occurrences | early logging mistake | redacted in tracked file; key remains in git history commit `7212f86` (accepted risk, §7 of SECURITY doc) |
| config endpoint exposed full key unauthenticated | original UX decision | possession-gated (commit `1a6b1f9`), verified 8/8 |

## 4. Explicit honesty table

| Category | Items |
|----------|-------|
| **PASSED (evidence recorded)** | 18/18 tool suite (local+public) · 8/8 security battery · audit battery A–E · UI/browser battery · protocol curl set · 3 real re-provision recoveries |
| **FAILED then FIXED** | 401 regression · cwd-dependent key load · max_tokens 1210 · stream-flag bug · config key exposure |
| **NOT PERFORMED** | destructive-reset test (refused: needs user approval + no supported restore guarantee — the 3 organic re-provisions are the coverage) · key rotation drill · sustained load/concurrency test · matrix M3a/M3b/M10/M11/M12 archived run · `tool_call:false` OpenCode behavior · multimodal/vision content parts |
| **IMPLEMENTED, NOT INDEPENDENTLY VERIFIED** | `parallel_tool_calls` beyond probe P1 · `stream_options` usage-in-stream beyond probe P2 · non-`stop`/`tool_calls` finish reasons · proxy behavior under concurrent SSE clients |
| **UNKNOWN** | upstream context ceiling (128000 is declared, not measured) · upstream quota windows · official platform persistence guarantees |
