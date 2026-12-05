# SOURCE_CODE_MAP.md
> Document 3 of 9 · Every important file, entry points, boot scripts, and a line-level map of the
> core server. Inspected on 2026-11-05 (HEAD commit `7f1d43c`, working tree clean).

---

## 1. Folder structure (provider-relevant subset)

```
/home/z/my-project/                        ← Next.js 16 project root (= git root)
├── Caddyfile                              23 ln  Edge reverse proxy (:81 → :3000, XTransformPort bypass)
├── worklog.md                                   Project history (Tasks 1–11), secrets redacted
├── mini-services/
│   └── glm-provider/                      ★ THE CORE SERVICE
│       ├── index.ts                       700 ln  Bun OpenAI-compatible server (port 3040)
│       ├── package.json                   10 ln   { name:"glm-provider", dev:"bun --hot index.ts", start:"bun index.ts" }
│       ├── .env                           1 ln    PROVIDER_API_KEY=<key> — mode 600, GITIGNORED, never committed
│       ├── key.sealed                     1 ln    AES-256-GCM sealed key blob — git-TRACKED, safe to commit
│       ├── node_modules/                          (bun install output)
│       └── provider.log                           (when manually restarted; boot path logs elsewhere)
├── src/app/api/provider/
│   ├── [...path]/route.ts                 98 ln   Catch-all proxy :3000→:3040 (SSE-safe)
│   └── config/route.ts                    121 ln  Possession-gated key disclosure for the UI
├── src/components/provider/               Arabic RTL UI (7 components, see §5)
├── src/hooks/
│   ├── use-provider-config.ts             Config fetch + sessionStorage unlock flow (shared cache)
│   └── use-origin.ts                      Hydration-safe window.location.origin
├── .zscripts/                             BOOT SCRIPTS (git-tracked)
│   ├── dev.sh                             165 ln  Dev boot: bun install, db:push, Next.js, unseal hook, mini-services
│   ├── start.sh                           153 ln  Packaged-deploy boot: Next.js prod, unseal hook, mini-services, Caddy fg
│   ├── mini-services-start.sh                     Shared mini-services launcher (prod path)
│   ├── unseal-provider-key.ts             79 ln   Boot-time key restore (cwd-independent)
│   ├── mini-service-glm-provider.log              Boot-time service log
│   └── build.sh / mini-services-*.sh / *.pid      Platform build machinery (not provider-specific)
├── scripts/                               TEST & SECURITY TOOLING (git-tracked)
│   ├── seal-provider-key.ts               70 ln   One-time AES-256-GCM sealing of the key
│   ├── test-provider-tools.py             150 ln  18-check E2E tool-calling suite (local or public URL)
│   ├── verify-final.py                    114 ln  8-check security/streaming battery vs PUBLIC URL
│   ├── audit-persistence.sh               84 ln   5-part persistence audit battery (A–E)
│   ├── audit-provider-matrix.py           235 ln  15-capability OpenCode compatibility matrix (M1–M15)
│   ├── verify-provider-key.py                     3-source key agreement check (env / config / chat)
│   ├── audit-key-exposure.py                      Git-history secret scan
│   ├── test-upstream-tools.ts                     Raw upstream probe: native tool-calling support
│   ├── test-upstream-extra-params.ts              Raw upstream probe: parallel_tool_calls/stream_options
│   ├── extract-oc-events.py                       Parses `opencode run --format json` transcripts
│   ├── restore-provider-env.py                    LEGACY (deprecated by sealed blob; see §6)
│   ├── opencode-e2e/opencode.json                 OpenCode config — LOCAL baseURL variant
│   ├── opencode-e2e-public/opencode.json          OpenCode config — PUBLIC preview baseURL variant
│   └── rate-limit-monitor.sh                      Upstream 429 recovery monitor (ops helper)
└── download/opencode-build-glm-provider.md        Historical build log
```

## 2. Main entry points

| Entry | Command | Context |
|-------|---------|---------|
| Service (dev) | `bun --hot index.ts` in `mini-services/glm-provider/` | started by `dev.sh` → `bun run dev` |
| Service (manual) | `cd mini-services/glm-provider && (bun run dev > provider.log 2>&1 &)` | documented restart command |
| Service (prod-style) | `bun mini-services/glm-provider/index.ts` from project root | exercises cwd-independent key path (audit test D) |
| Proxy/UI | `bun run dev` (root) → Next.js :3000 | started by `dev.sh` |
| Full boot (sandbox) | platform → `.zscripts/dev.sh` | verified via `/tmp/boot-timeline.log` |
| Full boot (packaged) | `.zscripts/start.sh` → ends with `exec caddy run --config Caddyfile` | |

## 3. Line-level map of `mini-services/glm-provider/index.ts` (700 lines)

| Lines | Section | What it does |
|-------|---------|--------------|
| 1–20 | Header docstring | The five "hard-won lessons" (model rewrite, max_tokens 1210 clamp, stream flag, resetZAI self-heal, native tool passthrough) — read this first |
| 22–28 | Imports + constants | `z-ai-web-dev-sdk`; `PORT=3040`, `MODEL_ID="glm-5.3-flash"`, `MAX_OUTPUT_TOKENS=98304` |
| 37–65 | `loadApiKey()` + fail-fast | 3-step cwd-independent key resolution; empty key → `[fatal]` + `process.exit(1)` |
| 71–82 | ZAI client singleton | `getZAI()` (lazy `ZAI.create()`), `resetZAI()` for auth self-healing |
| 88–90 | `log()` | ISO-timestamped console logging |
| 96–123 | CORS + JSON helpers | `CORS_HEADERS` (`*`, expose `X-Request-Id`), `json()`, `openAIError()` (correct `type` per status: 401→invalid_request_error, 429→rate_limit_error) |
| 130–150 | `extractText()` | Flatten any content shape (string/parts/object) to text; **never throws** |
| 160–213 | `sanitizeMessages()` | Native tool-calling message sanitizer (detail in TOOL_CALLING_PROTOCOL.md §2) |
| 219–226 | `toFiniteNumber()` | Number or numeric-string → finite number, else null |
| 228–279 | `buildPayload()` | Full request normalization (detail in TECHNICAL_ARCHITECTURE.md §3) |
| 285–326 | Error classification | `isRateLimitError`, `isAuthError` (incl. Chinese tokens 过期/认证/鉴权), `upstreamStatus` |
| 328–353 | Error detail extraction | `upstreamMessage` (JSON body parsed, 500-char cap), `upstreamCode` |
| 358–396 | `callUpstream()` | Retry loop: 429→1.2s retry once; auth→resetZAI()+retry once; else fail |
| 402–435 | `buildNonStreamResponse()` | Model rewrite + `served_model`; synthesize OpenAI shape for weird upstream payloads |
| 438–447 | `jsonToSse()` | One-shot SSE wrapper (`data: {...}` + `data: [DONE]`) |
| 454–512 | `sseRewriteStream()` | Chunk-boundary-safe TransformStream; per-`data:`-line JSON rewrite; `[DONE]` preserved; parse-failure → original line |
| 518–548 | Auth | `extractClientKey` (Bearer/X-Api-Key), `keysMatch` (timing-safe), `unauthorized()` 401 shape |
| 554–580 | `serviceInfo()` | GET `/` descriptor (endpoints, features, limits, auth) |
| 582–654 | `handleChatCompletions()` | Auth → parse body (400 on malformed) → buildPayload → messages-nonempty check (400) → callUpstream → stream/JSON decision tree |
| 660–698 | `Bun.serve()` | Router: OPTIONS 204; GET `/`,`/health`,`/v1/models`; POST `/v1/chat/completions`; 404; catch-all 500 |
| 700 | startup log | `glm-provider listening on http://localhost:3040 ...` |

## 4. The roles you asked to inspect (current versions, not assumptions)

### `key.sealed` — the committable sealed key
One-line JSON (161 bytes), git-**tracked**. Fields (produced by `seal-provider-key.ts`):
```json
{ "v": 1, "alg": "AES-256-GCM", "iv": "<base64 12B>", "ct": "<base64 ciphertext>",
  "tag": "<base64 16B GCM tag>", "fp": "<sha256-12 fingerprint of the plaintext key>" }
```
Ciphertext of `PROVIDER_API_KEY`; decryption key material = `SHA-256("glm-provider-seal-v1:" + apiKey from /etc/.z-ai-config)`. Useless without the platform file. `fp` lets the unsealer verify a successful decrypt **without** exposing the key.

### Seal / unseal scripts
- `scripts/seal-provider-key.ts` (70 ln): reads `.env` + `/etc/.z-ai-config` → AES-256-GCM
  encrypt → atomic write (`key.sealed.tmp` → rename, mode 644) → prints **fingerprints only**.
  Run once at setup, and again only when rotating the key.
- `.zscripts/unseal-provider-key.ts` (79 ln): boot-time restore. cwd-independent (resolves paths
  from `import.meta.dir`), behavior:
  1. Load blob + platform credential; derive the same KEK.
  2. Decrypt; **GCM auth-tag failure → clear error + exit 1** ("platform credential has changed
     since sealing… generate a new key, update OpenCode, re-run seal, commit") — `.env` untouched.
  3. `fp(key) !== blob.fp` → exit 1 (corrupt blob).
  4. Idempotent: if `.env` already has the same fingerprint **and** mode 600 → "already present
     and correct — no changes", exit 0.
  5. Otherwise atomic write `.env` (mode 600 via tmp+rename+chmod).

### Boot hooks (`dev.sh` / `start.sh`) — current, verified wiring
- `.zscripts/dev.sh` lines 44–53: **inside `start_mini_services()`, before the service loop**:
  `bun .zscripts/unseal-provider-key.ts || echo "WARN: … the provider will fail fast"`.
- `.zscripts/start.sh` lines 115–121: same hook **before `mini-services-start.sh`**.
- Both tolerate unseal failure (WARN only) — the provider's own fail-fast then prevents a keyless
  zombie. This two-guard design is deliberate: no key → no service → obvious error, instead of
  serving 401s (the original October regression).

### `/api/provider/v1/*` (`[...path]/route.ts`)
Pure transport bridge; holds **no secrets**. Details in TECHNICAL_ARCHITECTURE.md §2 Layer 2.

### `/api/provider/config` (`config/route.ts`)
Reads `.env` **server-side** and answers:
- correct `Bearer`/`X-Api-Key` presented (constant-time compare of sha256 digests) →
  `{ model, apiKey: <full>, apiKeyMasked, keyFingerprint: sha12, keyRequired: true, unlocked: true }`
- otherwise → `{ apiKey: null, apiKeyMasked: "sk1••••••••••last4", keyFingerprint, unlocked: false, hint }`
- `.env` missing → `{ apiKey:null, ..., error }` with 200 + `Cache-Control: no-store` always.

### UI components (`src/components/provider/`)
`status-badge` (polls `/api/provider/v1/models` every 20 s), `connection-info` (masked key,
**paste-key-once unlock panel** → sessionStorage, client-only), `playground` (manual SSE parser,
thinking switch, usage/TTFT badges), `quick-integration` (Cline/curl/Python/Node tabs built from
the live origin), `code-block`, `theme-toggle`, `theme-provider`. Layout: `layout.tsx` sets
`lang="ar" dir="rtl"`, Cairo font.

## 5. Dependencies (provider path)

- `z-ai-web-dev-sdk@^0.0.18` — the only runtime dependency of the mini-service (resolved from the
  project root `node_modules`; the service dir has its own `node_modules` from `bun install`).
- Next.js route handlers: `next/server` only.
- Test batteries: Python 3 stdlib only (`urllib`, `json`, `hashlib`) — no pip installs.
- OpenCode side (client): `@ai-sdk/openai-compatible` npm package.

## 6. Deprecated / legacy (documented so you don't copy them)

- `scripts/restore-provider-env.py` — the pre-sealing recovery path (recovered the key from a
  worklog record during the October regression). **Deprecated** by the sealed-blob scheme
  (worklog Task 10) but the file is still tracked in git (re-added by the post-re-provisioning
  auto-commit `7f1d43c`). Do not use; treat the sealed blob as the only recovery mechanism.
- `sanitizeMessages` legacy branch: `function` role → user-text `"[name result]\n<content>"`
  (kept only for very old clients; OpenCode never sends it).
