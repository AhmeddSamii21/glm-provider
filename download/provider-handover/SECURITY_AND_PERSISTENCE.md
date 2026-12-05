# SECURITY_AND_PERSISTENCE.md
> Document 6 of 9 · Key storage, sealing, boot-time restore, endpoint protection, and what
> actually survives a sandbox re-provisioning — with the recorded evidence.
>
> **No secret appears in this document.** The key is referenced only by its sha256-12 fingerprint
> `4daa3a418e77`.

---

## 1. Threat model and asset inventory

| Asset | Location | Git? | Exposure rule |
|-------|----------|------|---------------|
| Provider API key (plaintext) | `mini-services/glm-provider/.env` | **NO** (gitignored) | mode 600; only process-local |
| Sealed key (ciphertext) | `mini-services/glm-provider/key.sealed` | **YES** | safe to commit — useless without the platform file |
| Platform credential | `/etc/.z-ai-config` | n/a (platform-managed, outside project) | never read into git/logs/code; only in-memory KEK derivation |
| Key fingerprint | sha256-12 hex (`4daa3a418e77`) | yes (in docs/logs) | not a secret; used for agreement checks |
| Upstream SDK credential use | inside `z-ai-web-dev-sdk` | n/a | never surfaced by the provider |

## 2. Client-key authentication (`index.ts` 518–548)

- Accepted headers: `Authorization: Bearer <key>` (case-insensitive) or `X-Api-Key`.
- `keysMatch()`: length check, then `crypto.timingSafeEqual` — constant-time comparison.
- Missing/wrong key → OpenAI-shaped `401` (`code:"invalid_api_key"`) with a remediation hint.
- Key resolution at boot (`loadApiKey()`, lines 37–55), cwd-independent:
  1. `process.env.PROVIDER_API_KEY` (Bun auto-loads the service `.env` when started from the
     service dir);
  2. `<cwd>/.env`;
  3. `<cwd>/mini-services/glm-provider/.env` (production-style launch from project root — added
     in commit `e291b7c` after audit battery test D caught the gap).
- **Fail-fast** (lines 57–65): no key found → `[fatal]` log + `process.exit(1)`. A keyless
  provider cannot exist. This is the direct fix for the 2026-10-29 401 regression where the boot
  script started a keyless service that answered every request with 401.

## 3. Key sealing (AES-256-GCM) — `scripts/seal-provider-key.ts`

```
kek (32 bytes) = SHA-256( "glm-provider-seal-v1:" + apiKey(from /etc/.z-ai-config) )
iv             = random 12 bytes
ciphertext     = AES-256-GCM( providerKey, key=kek, iv )
blob written   = { v:1, alg:"AES-256-GCM", iv: b64(iv), ct: b64(ct), tag: b64(16-byte auth tag),
                   fp: sha256-12(providerKey) }        → mini-services/glm-provider/key.sealed
```

- Written atomically (tmp + rename), mode 644 (it is ciphertext — commit-safe).
- The **decryption key material lives only in a platform-managed file** that is never in git, and
  the label `"glm-provider-seal-v1"` domain-separates the derivation.
- Prints **fingerprints only**; the plaintext key never reaches stdout/logs.
- Run once at setup (and again only on key rotation).

Why this design: the only storage guaranteed to survive sandbox re-provisioning is **git-tracked
files + platform-managed files** (verified, §5). So the secret is split across both: ciphertext
in git, decryption material in the platform file. Neither alone is sufficient.

## 4. Possession-gated config endpoint — `src/app/api/provider/config/route.ts`

History: originally the endpoint returned the full key unauthenticated (UI copy-key UX) — flagged
in worklog Task 9 as a finding, fixed in commit `1a6b1f9`.

Current behavior (verified by `verify-final.py` checks 1–3, 8/8 PASS):

| Request | Response |
|---|---|
| No key presented | `{ model, apiKey: null, apiKeyMasked: "sk1••••••••••xxxx", keyFingerprint: sha12, keyRequired: true, unlocked: false, hint }` — **no full key** |
| Wrong key | same as above + `error: "Presented key is incorrect."` — **no full key** |
| Correct key (proves possession) | `{ ..., apiKey: <full>, unlocked: true }` |

- Comparison is constant-time: sha256 both sides then `timingSafeEqual`.
- `Cache-Control: no-store` always; `dynamic = "force-dynamic"`.
- UI flow: user pastes the key **once** in `connection-info` ("Unlock") → `unlockWithKey()` calls
  the config endpoint with `Authorization: Bearer` → on success the key is kept in
  **sessionStorage (client-side, per-tab, never sent to the server for storage)** and all
  components re-render unlocked (`use-provider-config.ts` module-level cache + subscribers).

## 5. What survives a re-provisioning — the verified persistence model

Recorded events (no destructive test was ever triggered on purpose):

| Event | What was observed |
|-------|-------------------|
| 2026-10-28 ~18:24 | Re-provision wiped `mini-services/glm-provider/.env` (untracked) → keyless boot → **401 regression** (root-caused from boot logs; worklog Task 9). Git-tracked files + `/etc/.z-ai-config` + root `.env` (DATABASE_URL) survived. |
| 2026-10-29 11:28 | First re-provision **with** the sealed-key scheme live: boot hook unsealed, `.env` recreated (mode 600), provider auto-started with the **same** fingerprint `4daa3a418e77`; auth + tool suite green again. |
| 2026-11-05 16:57 | Second re-provision with the scheme live: identical outcome (`.env` mtime 16:57:16, fingerprint `4daa3a418e77`, `/health` 200, chat 200). |

**Survival rules (evidence-based):**

| Class | Examples | Survives? |
|-------|----------|-----------|
| Git-tracked files | `index.ts`, `key.sealed`, `dev.sh`, `start.sh`, `db/custom.db`, `package.json` | ✅ restored from HEAD |
| Platform-managed files | `/etc/.z-ai-config` | ✅ (observed 3×; NOT officially guaranteed, see §7) |
| Gitignored/untracked files | `glm-provider/.env`, logs, `provider.log` | ❌ wiped |
| Running processes | bun services | ❌ restarted by boot scripts |

Boot-time sequence (both `dev.sh` and `start.sh`):

```
platform boot → dev.sh/start.sh
  ├─ [unseal hook] bun .zscripts/unseal-provider-key.ts      ← BEFORE any mini-service starts
  │     ├─ .env already correct (fp match + mode 600) → no-op (idempotent)
  │     ├─ .env missing/keyless/mismatch → atomic rewrite (mode 600)
  │     └─ failure → exit 1 → boot logs WARN → provider fail-fast (no keyless zombie)
  └─ start mini-services (bun install + bun run dev per service dir)
```

## 6. Fail-safe properties of the unseal path (all exercised by `audit-persistence.sh`)

| Test | Scenario | Expected | Result |
|------|----------|----------|--------|
| A | run unseal twice | 2nd run: "already present and correct", no rewrite, exit 0 | **PASS** |
| B | tampered ciphertext (1 bit flipped in `ct`) | decrypt/auth-tag failure → exit 1, `.env` untouched (fingerprint unchanged) | **PASS** |
| C | blob missing | exit 1 with clear message | **PASS** |
| D | launch service from project root (production-style cwd) | key found via path ③ → 200 on chat | **PASS** (after fix `e291b7c`) |
| E | delete `.env` entirely → unseal → start → chat | same fingerprint restored, service green | **PASS** |

## 7. Honest limitations and open risks

1. **The key is in local git history.** Commit `7212f86` (2026-10-28 00:27) captured the key via
   the old worklog; redaction happened later (Task 9), but history rewrite was deliberately **not**
   done. Risk assessed low: 0 git remotes, sandbox-local only. Rotation is optional and was
   **not performed** (decision: preserve the key so OpenCode needs zero reconfiguration).
2. **`/etc/.z-ai-config` stability is evidence-based, not contractual.** A 2026-10-29 web search
   found **no official z.ai documentation** supporting persistent secrets/env/keys for preview
   sandboxes (worklog Task 11). If the platform file ever changes, unseal fails **safely**
   (exit 1) and recovery is: generate a new key → update OpenCode → re-run `seal-provider-key.ts`
   → commit.
3. **The platform may rate-limit the upstream account credential** (observed 2026-10-29: sustained
   upstream 429 for ≥10 min; direct SDK calls equally blocked; cleared later the same day —
   verified 200 again on 2026-11-05). This is an account-quota matter, not a code defect.
4. **No rotation drill** (generate → re-seal → reconfigure) has ever been executed end-to-end —
   the procedure above is documented from code reading, NOT VERIFIED by execution.
5. `key.sealed` + git history means anyone with repo access AND a copy of the platform file could
   decrypt; inside the sandbox both live together, so the scheme protects against **re-provision
   data loss**, not against a full sandbox compromise.

## 8. What must never be exposed publicly (checklist for migration)

- [ ] `PROVIDER_API_KEY` plaintext (any file, log, screenshot, chat)
- [ ] `/etc/.z-ai-config` contents (or your platform's equivalent credential file)
- [ ] Full key via `/api/provider/config` without possession proof (test with the 3-case battery)
- [ ] `.env` committed to git (keep it gitignored; verify with `git check-ignore`)
- [ ] Key material in worklogs/docs (fingerprint-only rule; grep tracked files for the pattern)
