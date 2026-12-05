# Task: Build "glm-provider" — a production-ready OpenAI-compatible API gateway for GLM

You are an autonomous coding agent with full file-system access. Build the project below
end-to-end, run the acceptance tests, and fix failures until all pass. Do not skip any rule
marked R1–R9 — each one encodes a real upstream failure that was debugged in production.

## 1. Mission

Expose an OpenAI-compatible API at `{origin}/api/provider/v1`, protected by an API key, that
any OpenAI SDK client (Cline, Roo Code, OpenCode, curl, python-openai) can use with zero
changes. Internally, forward chat completions to the Z.ai GLM backend via the
`z-ai-web-dev-sdk` npm package, which reads the account token from `/etc/.z-ai-config`
(fallback `~/.z-ai-config`) automatically. **Never hardcode any Z.ai credentials.**
Full SSE streaming support is mandatory.

## 2. Environment checks (do these FIRST — stop and report if any fail)

1. `bun --version` succeeds (Bun is the runtime).
2. `test -f /etc/.z-ai-config || test -f ~/.z-ai-config` — upstream credentials exist.
3. `z-ai-web-dev-sdk` installs cleanly (`bun add z-ai-web-dev-sdk`).

If check 2 fails, STOP and tell the user to follow §7 (Variant B) instead.

## 3. Files to create

```
mini-services/glm-provider/
├── index.ts          # entire Bun service, single file (~500 lines)
├── package.json      # {"name":"glm-provider","type":"module","private":true,
│                     #  "scripts":{"dev":"bun --hot index.ts","start":"bun index.ts"}}
└── .env              # PROVIDER_API_KEY=sk-<32 random chars — generate one>

src/app/api/provider/[...path]/route.ts   # Next.js App Router catch-all proxy → :3040
src/app/api/provider/config/route.ts      # returns {model, apiKey, keyRequired} for a UI
```

## 4. Mini-service spec (`index.ts`)

Constants: `PORT = 3040`, `MODEL_ID = "glm-5.3-flash"`, `MAX_OUTPUT_TOKENS = 98304`.
Read `PROVIDER_API_KEY` from `.env` (Bun auto-loads it). If missing: log `[fatal]` and exit 1.

### 4.1 Routes

| Method | Path                     | Auth | Behavior |
|--------|--------------------------|------|----------|
| GET    | `/`                      | none | service info JSON: service name, model, endpoints map, features array, `limits.max_output_tokens`, auth description |
| GET    | `/health`                | none | `{status:"ok", service:"glm-provider", model: MODEL_ID}` |
| GET    | `/v1/models`             | none | OpenAI list shape: `{object:"list", data:[{id:MODEL_ID, object:"model", created, owned_by:"zai"}]}` |
| POST   | `/v1/chat/completions`   | key  | main handler (§4.3) |
| OPTIONS| `*`                      | none | 204 + CORS headers |
| any    | `*`                      | none | 404 in OpenAI error format, code `not_found` |

### 4.2 Auth

- Accept `Authorization: Bearer <key>` (regex, case-insensitive scheme) or `X-Api-Key` header.
- Compare using `crypto.timingSafeEqual` with an equal-length guard; fall back to `===` if it throws.
- Missing/wrong key → 401, OpenAI error format, `code: "invalid_api_key"`, message explains both accepted header forms and where the key is stored.

### 4.3 Chat-completions handler — hard rules R1–R9

**R1 — Model rewriting.** The upstream serves the account's real model (e.g. `glm-4-plus`)
regardless of the requested name. In EVERY non-stream response AND every SSE chunk: set
`model = <requested model>` and add `served_model = <what upstream actually reported>`
(track the last seen upstream model across chunks). Normalized requested model =
`body.model` lowercased/trimmed, defaulting to `MODEL_ID`.

**R2 — max_tokens clamping.** Upstream rejects values > 98304 with error 1210. Accept
`max_tokens` OR `max_completion_tokens`, as number OR numeric string; round it; clamp into
`[1, 98304]`; log `clamped max_tokens N -> M` when changed. Non-numeric values: ignore
silently (log), never 4xx. (Cline sends 128000 by default — this rule is why Cline works.)

**R3 — stream flag.** Copy `stream` from the request BODY into the upstream payload:
`stream: body.stream === true`. Never hardcode it, never read it from anywhere else.

**R4 — sanitizeMessages() must NEVER throw.**
- Keep `system` / `user` / `assistant` roles, flattening content to plain text. Content may
  be: string → as-is; array of parts → join each part's `.text` with `\n`; object →
  `JSON.stringify`; number/boolean → `String()`; null/undefined → `""`.
- `assistant` message WITH non-empty `tool_calls` → keep text, append
  `[Note: this assistant message contained tool calls (<names>) which are not supported by this provider. Their results, if any, appear in the following message(s).]`
- `tool` / `function` role → convert to a `user` message: `"[<name || tool_call_id> result]\n<content>"`.
- Messages with empty flattened content are skipped. Unknown roles with content become `user`.
- Wrap each message in its own try/catch AND the whole loop in try/catch.

**R5 — thinking passthrough.** `payload.thinking = {type:"enabled"}` if
`body.thinking?.type === "enabled"`, else `{type:"disabled"}`. Always present.

**R6 — numeric params.** Copy `temperature`, `top_p`, `presence_penalty`,
`frequency_penalty` only when finite numbers (or finite numeric strings); skip otherwise.

**R7 — retries and self-healing.** Call `zai.chat.completions.create(payload)` through a
singleton `getZAI()` / `resetZAI()` pair. On error:
- Error string matches 429 or /rate\s*limit/i → wait 1.2 s, retry ONCE.
- Error string matches auth patterns (`401`/`403`, `unauthorized`, `authentication`,
  `invalid api key`, `expired`, `token invalid/过期/失效`, `认证`, `鉴权`) → `resetZAI()`
  (forces the SDK to re-read `/etc/.z-ai-config`) and retry ONCE.
- Then map the failure: extract `status <code>: <body>` from the error string; try
  `JSON.parse(body)` to pull `error.message` / `error.code`; else infer 429/401 by pattern;
  else 502. Respond in OpenAI error format with that status/message/code.

**R8 — SSE.**
- If `stream === true` and upstream returned a `ReadableStream` → pipe through a
  `TransformStream`: decode bytes incrementally, buffer, split on `"\n"`, keep the trailing
  partial line in the buffer. For each complete line starting with `data:`: strip `data:`,
  if payload is `[DONE]` or empty pass through untouched; else `JSON.parse` (on failure keep
  the ORIGINAL line), rewrite model per R1, re-emit `data: <json>`. On any transform error,
  forward the raw chunk — never break the stream. Flush any remaining buffer at the end.
- If `stream === true` but upstream returned plain JSON → wrap it: one `data:` line + `data: [DONE]`.
- Stream response headers: `Content-Type: text/event-stream; charset=utf-8`,
  `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`,
  `X-Accel-Buffering: no`, plus CORS.

**R9 — Global hardening.**
- CORS on EVERY response: `Access-Control-Allow-Origin: *`, Methods `GET, POST, OPTIONS`,
  Headers `Authorization, Content-Type, X-Api-Key, X-Request-Id`, Expose
  `Content-Type, X-Request-Id`, Max-Age `86400`.
- Malformed JSON body → 400 "Request body is not valid JSON." (OpenAI format,
  `invalid_request_error`). Body not an object → 400. `messages` missing/empty after
  sanitization → 400 "messages must be a non-empty array."
- Wrap the whole fetch handler in try/catch → 500 "Internal provider error." (OpenAI format).
- Timestamped logging: per request (model, stream, message count, max_tokens, thinking type)
  and per retry/failure. Log usage tokens when present.

## 5. Next.js proxy specs

### `src/app/api/provider/[...path]/route.ts`
- `export const dynamic = "force-dynamic"`, `runtime = "nodejs"`. Export GET, POST, OPTIONS.
- Target: `http://localhost:3040/<path joined>/<url.search>` (OPTIONS returns 204 + CORS locally).
- Forward ONLY these request headers: `authorization`, `x-api-key`, `content-type`, `accept`, `x-request-id`.
- Body: `await req.arrayBuffer()` for non-GET/HEAD (request JSON is small; response still streams).
- `fetch(target, { method, headers, body, signal: req.signal, cache: "no-store" })` — aborts must propagate.
- Respond with upstream `status` and `upstream.body` untouched + CORS + stream headers
  (`Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`) + upstream Content-Type.
- On fetch failure → 502 OpenAI-format JSON, `code: "provider_unreachable"`; if
  `req.signal.aborted` say "Client aborted the request.", else include the fix hint:
  `cd mini-services/glm-provider && (bun run dev > provider.log 2>&1 &)`.

### `src/app/api/provider/config/route.ts`
- `dynamic = "force-dynamic"`. Read `mini-services/glm-provider/.env` relative to
  `process.cwd()` with `fs/promises`. Tiny parser: split lines, skip blanks/`#`, split on
  first `=`, trim, strip surrounding quotes. Return 200 always:
  `{model: MODEL_ID, apiKey: <string|null>, keyRequired: true}` (+ `error` field when the
  file is unreadable or the key is missing). Header `Cache-Control: no-store`.

## 6. Acceptance tests (run ALL, show actual outputs)

1. `curl -s localhost:3040/health` → `{"status":"ok",...}`.
2. `curl -s localhost:3040/v1/models` (no auth) → 200 model list.
3. POST `/v1/chat/completions` with a WRONG key → 401, `code:"invalid_api_key"`.
4. POST with the correct key and `"max_tokens": 128000` → 200; response has
   `model == "<requested>"`, `served_model` present; service log shows
   `clamped max_tokens 128000 -> 98304`.
5. Same request through the Next.js proxy `.../api/provider/v1/chat/completions` with
   `"stream": true` → body is `data: {...}` lines, every chunk has the requested model,
   terminated by `data: [DONE]`.
6. Messages array containing an assistant `tool_calls` message + a `tool` role message →
   200 (sanitized upstream), not 5xx.
7. Kill the mini-service → proxy returns 502 `provider_unreachable`; restart it after.

## 7. Variant B — running OUTSIDE this sandbox (no /etc/.z-ai-config)

Keep the entire architecture and R1–R9 unchanged, but swap the upstream adapter: instead of
`zai.chat.completions.create(payload)`, POST the same payload to
`https://api.z.ai/api/paas/v4/chat/completions` with header
`Authorization: Bearer <ZAI_API_KEY>` (add `ZAI_API_KEY` to the service `.env`; user brings
their own key). Read the response as `res.body` (a ReadableStream) so R8 works identically.
Write the upstream call behind ONE interface so both adapters (SDK / HTTP) are drop-in.

## 8. Definition of done

- [ ] All files created; service starts clean with `bun run dev`
- [ ] Acceptance tests 1–7 all pass (paste the outputs)
- [ ] R1–R9 visibly implemented; header comment in `index.ts` documents them
- [ ] No secrets in source code — only the generated `PROVIDER_API_KEY` in `.env`
