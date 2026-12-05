# TECHNICAL_ARCHITECTURE.md
> Document 2 of 9 · Runtime, endpoints, forwarding, streaming, auth, exposure.
> Every section cites the actual file it was extracted from.

---

## 1. Runtime and execution environment

| Component | Version / value | Where verified |
|-----------|-----------------|----------------|
| Bun (service runtime + package manager) | 1.3.14 | `bun --version` |
| Next.js (proxy + UI) | ^16.1.1 | root `package.json` |
| React | ^19.0.0 | root `package.json` |
| z-ai-web-dev-sdk (upstream client) | ^0.0.18 | root `package.json` |
| Python 3 (test batteries) | system | `scripts/*.py` |
| Caddy (edge reverse proxy) | platform-provided | `Caddyfile` |
| Node runtime for Next route handlers | `export const runtime = "nodejs"` | both route files |
| Service dev mode | `bun --hot index.ts` (hot reload) | `mini-services/glm-provider/package.json` |

Languages: **TypeScript** (service + proxy + UI), **Bash** (boot scripts), **Python** (test
batteries). No database is used by the provider itself (stateless proxy); the Next.js app has a
Prisma/SQLite DB for its own UI purposes, unrelated to the provider.

## 2. Server architecture (two layers)

### Layer 1 — `glm-provider` mini-service (Bun, port 3040)

Single-file Bun server (`mini-services/glm-provider/index.ts`, 701 lines). No framework —
`Bun.serve({ port: 3040, hostname: "0.0.0.0", fetch(req) })` with manual routing:

| Method | Path | Auth | Behavior |
|--------|------|------|----------|
| OPTIONS | any | none | `204` + CORS headers (preflight) |
| GET | `/` | none | Service descriptor JSON (`serviceInfo()`): model, endpoints, features, limits, auth headers |
| GET | `/health` | none | `{ status:"ok", service:"glm-provider", model:"glm-5.3-flash" }` |
| GET | `/v1/models` | **none** (intentional — UI status badge + client model lists) | OpenAI `object:"list"` with one entry `id:"glm-5.3-flash"`, `owned_by:"zai"` |
| POST | `/v1/chat/completions` | **required** | The whole protocol implementation |
| any | anything else | none | OpenAI-shaped `404 {"error":{"code":"not_found"}}` |
| — | unhandled exception | — | OpenAI-shaped `500 "Internal provider error."` (catch-all in fetch) |

### Layer 2 — Next.js proxy (public exposure)

`src/app/api/provider/[...path]/route.ts` — catch-all route handler, `dynamic = "force-dynamic"`:

- Builds target as `http://localhost:3040/<joined path><search>` (query string preserved).
- Forwards **only** these headers upstream: `authorization`, `x-api-key`, `content-type`,
  `accept`, `x-request-id` (deliberate allowlist).
- Request body: buffered via `req.arrayBuffer()` (JSON payloads are small; the *response* is what
  streams).
- **Response body streamed through untouched** (`new Response(upstream.body, ...)`) — SSE-safe.
  Adds `Cache-Control: no-cache, no-transform` + `X-Accel-Buffering: no` to prevent buffering.
- Client aborts propagate via `signal: req.signal` — if OpenCode cancels, the upstream request is
  aborted too.
- On connection failure: OpenAI-shaped `502 {"error":{"code":"provider_unreachable", ...}}` with a
  remediation hint in the message.
- Exports `GET`, `POST`, `OPTIONS` (204 + CORS).

`src/app/api/provider/config/route.ts` — possession-gated key/config disclosure (see
`SECURITY_AND_PERSISTENCE.md` §4).

## 3. Request forwarding mechanism (protocol adaptation)

`buildPayload(body)` (index.ts lines 228–279) transforms the OpenAI request into the upstream
payload:

1. **Model normalization:** lowercase+trim; default `glm-5.3-flash` (clients sending
   `GLM-5.3-FLASH` still work — verified in worklog V2).
2. **Messages:** `sanitizeMessages()` (see `TOOL_CALLING_PROTOCOL.md` §2).
3. **Always set:** `thinking: body?.thinking?.type === "enabled" ? {type:"enabled"} : {type:"disabled"}`,
   `stream: body?.stream === true`.
4. **Native tool passthrough:** `tools` (if non-empty array), `tool_choice` (if not
   undefined/null), `parallel_tool_calls` (if boolean — "Accepted by upstream (probed 2026-10-28)
   and emitted by OpenCode's AI SDK"), `stream_options` (if object).
5. **Numeric params allowlist:** `temperature`, `top_p`, `presence_penalty`, `frequency_penalty`
   — forwarded only if finite numbers (number or numeric string accepted).
6. **max_tokens clamp:** accepts `max_tokens` **or** `max_completion_tokens`, number or numeric
   string, `Math.round` then clamp into `[1, 98304]`; logs when clamping (e.g.
   `clamped max_tokens 128000 -> 98304`). Rationale: upstream error `1210` rejects >98304, and
   OpenCode/Cline send 128000 by default.
7. Everything else in the client body is **dropped** (safe unknown-field policy).

### Upstream call with retry + self-healing (`callUpstream`, lines 358–396)

```
loop:
  zai = getZAI()                            # singleton, ZAI.create() once
  result = zai.chat.completions.create(payload)
  return ok
on error:
  429 / rate limit detected  (isRateLimitError: /\b429\b/ or /rate\s*limit/i)
      → retry once after sleep(1200 ms)
  auth error detected        (isAuthError: 401/403, "unauthorized", "authentication",
      "invalid api key", "expired", token 过期/失效, 认证, 鉴权)
      → resetZAI()  (SDK singleton = null → re-reads /etc/.z-ai-config) → retry once
  otherwise → UpstreamFail{status, message, code}
```

Status/message/code extraction (`upstreamStatus/Message/Code`, lines 317–353): regex
`\bstatus\s+(\d{3})\b` out of the SDK error string, JSON-parse the body part, map 4xx-5xx;
fallbacks → 429 if rate-limit-looking, 401 if auth-looking, else 502. Message truncated to 500
chars, code pulled from `error.code`/`code`.

## 4. Response transformation

### Non-stream (`buildNonStreamResponse`, lines 402–435)

- If upstream returned a proper `choices` array → keep it, then:
  `served_model = resp.model` (real model, preserved), `resp.model = modelRequested`.
- If upstream returned an unexpected shape (plain string/object) → **synthesize** a valid
  OpenAI response: `chatcmpl-<uuid>`, `object:"chat.completion"`, one choice with flattened text
  (`extractText` handles string / parts-array / object content), `finish_reason:"stop"`, pass
  through `usage` when present.

### Streaming (SSE) implementation — the most delicate part (lines 437–512)

Two helpers plus a decision tree:

- `jsonToSse(resp)` — if upstream answered JSON even though `stream:true` was requested, wrap the
  built response as a **one-shot SSE**: `data: {json}\n\n` + `data: [DONE]\n\n`.
- `sseRewriteStream(upstream, modelRequested, tag)` — a `TransformStream` over the upstream
  `ReadableStream<Uint8Array>`:
  - **Chunk-boundary safe:** decodes with `{stream:true}` into a string buffer, splits on `\n`,
    keeps the trailing partial line in the buffer, and `flush()` rewrites whatever remains at end
    of stream. (SSE JSON objects can be split across TCP chunks — this is a classic bug avoided.)
  - **Per-line rewrite (`rewriteLine`):** only lines starting with `data:` are touched; `[DONE]`
    passes through untouched; each data payload is `JSON.parse`d, `served_model` is set from the
    last seen real model, `model` is replaced with the requested ID, and the line is re-serialized.
    **On parse failure the original line is emitted unchanged** (never break a client stream).
  - **Transform errors** log and emit the raw chunk — the stream must never die mid-response.
- Decision tree in `handleChatCompletions` (lines 619–643): upstream `ReadableStream` → rewrite;
  upstream JSON → wrap as one-shot SSE; anything else → log + fall back to plain JSON response.

Response headers for streams:
`Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`,
`Connection: keep-alive`, `X-Accel-Buffering: no`, plus CORS.

## 5. Authentication and authorization

**Client→provider** (index.ts lines 518–548):

- Key sources accepted: `Authorization: Bearer <key>` (case-insensitive scheme) or `X-Api-Key`.
- Comparison: length check first, then `crypto.timingSafeEqual` (WebCrypto) — constant-time.
- Failure: OpenAI-shaped `401` with `code:"invalid_api_key"`, `type:"invalid_request_error"`, and
  a remediation message pointing to the UI and `.env`.
- `GET /v1/models` is intentionally open (UI badge polling); only chat completions require the key.

**Provider→upstream:** handled entirely by `z-ai-web-dev-sdk` reading `/etc/.z-ai-config`
(fields `baseUrl`, `apiKey`, `chatId`, `token`, `userId`). The provider never touches upstream
credentials itself — except through the SDK's auto-loading.

## 6. Environment variables and configuration

| Variable | Scope | Purpose |
|----------|-------|---------|
| `PROVIDER_API_KEY` | mini-service | The client-facing key. Resolution order (cwd-independent, lines 37–55): ① `process.env.PROVIDER_API_KEY` (bun auto-loads service `.env` when launched from the service dir) ② `<cwd>/.env` ③ `<cwd>/mini-services/glm-provider/.env` (production-style launch from project root — added in commit `e291b7c` after audit test D exposed the gap) |
| *(fail-fast)* | mini-service | Empty key → `console.error("[fatal] ...")` + `process.exit(1)` (lines 57–65). The service must never run keyless — this was the root cause of the 2026-10-29 401 regression |
| `PORT` | Next.js start script | defaults 3000 |
| `DATABASE_URL` | Next.js/Prisma | UI database, irrelevant to provider |

Hardcoded constants (deliberate, documented): `PORT=3040`, `MODEL_ID="glm-5.3-flash"`,
`MAX_OUTPUT_TOKENS=98304`, upstream `UPSTREAM="http://localhost:3040"` (in the proxy route).

## 7. How the Preview URL is exposed and accessed

```
https://preview-chat-<chat-id>.space-z.ai        ← platform edge (managed by Z.ai)
        │
        ▼  (inside sandbox)
Caddy :81   (Caddyfile)
  ├─ query XTransformPort=<p>  → reverse_proxy localhost:<p>   (escape hatch, e.g. :3040)
  └─ default                    → reverse_proxy localhost:3000  (Next.js)
                                        │
                                        ├─ /api/provider/v1/* → catch-all proxy → :3040
                                        ├─ /api/provider/config → gated config route
                                        └─ / (Arabic RTL provider UI)
```

- `Access-Control-Allow-Origin: *` on both layers → browser clients and the UI (served from the
  same origin anyway) can call the API from anywhere.
- Exposed response headers: `Content-Type`, `X-Request-Id`.
- The URL survived identical across re-provisionings (it is derived from the chat id).

## 8. How the service stays available during development

- **Boot chain (dev sandbox):** platform runs `.zscripts/dev.sh` → `bun install` →
  `bun run db:push` → Next.js dev server on :3000 → health check → `start_mini_services()`:
  ① **unseal hook** (`bun .zscripts/unseal-provider-key.ts`, before any service starts,
  dev.sh lines 44–53) → ② for each `mini-services/*` dir with a `dev` script: `bun install` +
  `exec bun run dev`, logs to `.zscripts/mini-service-<name>.log`, `disown`ed.
- **Boot chain (packaged deploy):** `.zscripts/start.sh` runs the unseal hook (lines 115–121)
  then `mini-services-start.sh`, then Caddy in foreground.
- **Hot reload:** `bun --hot index.ts` during development; plain `bun index.ts` for prod-style runs.
- **Manual restart command** (documented in code comments and worklog):
  `cd mini-services/glm-provider && (bun run dev > provider.log 2>&1 &)`
- **Self-healing at runtime:** auth-error → `resetZAI()` + retry; 429 → retry once; proxy 502
  shape tells you exactly how to restart when the mini-service is down.
- **Real-world proof:** the sandbox was re-provisioned on 2026-10-29 11:28 and 2026-11-05 16:57;
  in both cases the boot chain brought the provider back with the same key
  (fingerprint `4daa3a418e77`) with zero manual action.

## 9. Z.ai-specific vs portable

| Component | Z.ai-specific? | Notes |
|-----------|----------------|-------|
| Bun HTTP server, routing, CORS, OpenAI error shapes | **Portable** | zero platform coupling |
| Payload normalization, max_tokens clamp, model rewrite | **Portable pattern, upstream-specific values** | 98304 + served_model are GLM backend facts |
| SSE rewrite TransformStream | **Portable** | generic |
| `z-ai-web-dev-sdk` + `/etc/.z-ai-config` | **Z.ai-specific** | replace with target provider's client |
| Next.js catch-all proxy + Caddy port map | **Pattern portable; URLs/ports adapter-level** | |
| Sealed-key persistence + unseal hooks | **Pattern portable; secret source adapter-level** | KEK derives from a platform file here |
| Preview URL format | **Z.ai-specific** | other providers have their own |

See `CROSS_PROVIDER_MIGRATION_GUIDE.md` for the full portability analysis.
