# PROJECT_OVERVIEW.md
> Document 1 of 9 · Evidence-based extraction from the live Z.ai Preview Chat project
> All file/line references verified against the working tree on 2026-11-05.

---

## 1. The problem this project solves

The Z.ai Preview Chat sandbox gives the resident AI agent (and code running in the sandbox) access
to a GLM chat model **only through `z-ai-web-dev-sdk`** — a Node/Bun SDK whose credentials are
auto-loaded from the platform-managed file `/etc/.z-ai-config` (fields: `baseUrl` =
`https://internal-api.z.ai/v1`, `apiKey`, `chatId`, `token`, `userId`). There is **no
OpenAI-compatible HTTP endpoint** exposed by the platform for this account, and no key management
surface a normal API client could use.

Meanwhile **OpenCode** (and every OpenAI-SDK-based coding client: Cline, Roo Code, python-openai,
curl) requires an **OpenAI-compatible `baseURL`** speaking the standard
`POST /v1/chat/completions` protocol — including streaming SSE, `tools`/`tool_calls`, and a
well-formed error contract.

The gap: *SDK-only access inside a sandbox* vs *standard-protocol HTTP client outside it*.

## 2. Why the custom provider was necessary (not just a dumb proxy)

A plain TCP proxy would have failed. During development (recorded in `worklog.md`, tasks 1–3), the
following **upstream behaviors** were discovered and had to be adapted — each one is now codified
in `mini-services/glm-provider/index.ts` as a documented "hard-won lesson":

| # | Upstream behavior | Adaptation in the provider |
|---|-------------------|----------------------------|
| 1 | The backend serves the **account's own model** regardless of the requested `model` string | Rewrite `model` in every response/chunk to the requested ID and expose the real one as `served_model` (transparency) |
| 2 | Rejects `max_tokens > 98304` with error `1210` ("max_tokens参数非法：限制数值范围[1,98304]") — Cline/OpenCode send 128000 by default | Clamp `max_tokens`/`max_completion_tokens` into `[1, 98304]` |
| 3 | Requires the `stream` flag explicitly copied into the payload (forgetting it broke streaming) | `stream: body?.stream === true` read deliberately from the body |
| 4 | Auth tokens can go stale mid-run | On upstream auth error: `resetZAI()` the SDK singleton so it re-reads `/etc/.z-ai-config`, retry once (self-healing) |
| 5 | Speaks **native OpenAI tool-calling** (verified by probe scripts) | Forward `tools`/`tool_choice` untouched and preserve assistant `tool_calls` + `tool` role messages **natively** — never rewrite them into prose notes |
| 6 | Upstream 429 rate limiting | Retry once after 1.2 s, then surface a standard OpenAI `rate_limit_error` |
| 7 | `parallel_tool_calls` and `stream_options` accepted (probed 2026-10-28) | Forwarded when the client sends them |

Additionally the platform itself required adaptations:
- The sandbox is periodically **re-provisioned** (wipes gitignored files, restores git-tracked
  ones) → sealed-key persistence scheme (see `SECURITY_AND_PERSISTENCE.md`).
- The public surface is the **Preview URL** → a Next.js route-handler proxy bridges
  `https://<preview>/api/provider/v1/*` → `http://localhost:3040/*`.

## 3. How Z.ai Preview Chat is used in the architecture

The Preview Chat environment provides, and the project consumes:

| Platform capability | Role in this project |
|---------------------|----------------------|
| Public HTTPS preview URL per chat (`https://preview-chat-<chat-id>.space-z.ai`) | The public entry point OpenCode talks to |
| Platform reverse proxy → sandbox Caddy on `:81` → Next.js on `:3000` | Routes `/api/provider/*` to the Next.js proxy route handlers |
| Caddy `XTransformPort` escape hatch (`query XTransformPort=<port>` → `localhost:<port>`) | Bypass path to reach `:3040` directly for debugging |
| Sandbox filesystem with git | Holds the service source; git-tracked files survive re-provisioning |
| Platform-managed `/etc/.z-ai-config` | Upstream credential for the SDK + key material for the sealed blob |
| Boot script execution (`.zscripts/dev.sh` in dev sandbox; `.zscripts/start.sh` in packaged deploys) | Restarts Next.js **and** the mini-service after every re-provision, after unsealing the key |

## 4. How OpenCode communicates with the custom provider

OpenCode is configured (see `OPENCODE_INTEGRATION.md`) with:

- provider npm package `@ai-sdk/openai-compatible`
- `baseURL`: `http://localhost:3040/v1` (when running inside the sandbox) or
  `https://preview-chat-<chat-id>.space-z.ai/api/provider/v1` (from anywhere)
- `apiKey`: the provider key (OpenCode config supports `{env:VARNAME}` expansion)
- one model entry `glm-5.3-flash` with `tool_call: true` and limits
  `context: 128000, output: 98304`
- same entry repeated as `small_model`

OpenCode then behaves as if talking to any OpenAI provider: it sends standard chat payloads with
native `tools`, consumes SSE chunks, executes the tool calls it receives, and feeds back `tool`
role messages.

## 5. Complete request/response lifecycle

```
 OpenCode (anywhere)                         Z.ai Preview Chat sandbox
 ───────────────────                         ─────────────────────────
  POST https://preview-chat-<id>.space-z.ai/api/provider/v1/chat/completions
        Headers: Authorization: Bearer <PROVIDER_API_KEY>
                 Content-Type: application/json
                 body: { model, messages, tools?, tool_choice?, stream?, ... }
                    │
                    ▼  (platform edge)
        ┌───────────────────────────┐
        │ Caddy :81                 │  reverse_proxy localhost:3000
        └──────────┬────────────────┘
                   ▼
        ┌───────────────────────────┐
        │ Next.js :3000             │  src/app/api/provider/[...path]/route.ts
        │  - joins path+query       │  → http://localhost:3040/v1/chat/completions
        │  - copies auth/ct/accept  │  - body buffered (JSON), response STREAMED
        │  - propagates req.signal  │  - on ECONNREFUSED → OpenAI-shaped 502
        └──────────┬────────────────┘
                   ▼
        ┌───────────────────────────┐
        │ glm-provider :3040 (Bun)  │  mini-services/glm-provider/index.ts
        │ 1. timing-safe key check  │→ 401 invalid_api_key on failure
        │ 2. buildPayload()         │  model normalize, messages sanitize,
        │    tools/tool_choice pass │  max_tokens clamp [1,98304], stream flag
        │ 3. callUpstream()         │  z-ai-web-dev-sdk → internal-api.z.ai
        │    retry: 429→1.2s, 401/403→resetZAI()
        └──────────┬────────────────┘
                   ▼
        ┌───────────────────────────┐
        │ upstream GLM (account mdl)│  returns JSON or SSE ReadableStream
        └──────────┬────────────────┘
                   ▼
        response shaping in provider:
        - non-stream: buildNonStreamResponse() → model:=requested, +served_model
        - stream: sseRewriteStream() rewrites `model` on every data: line
          (safe JSON.parse, original line on failure), keeps `data: [DONE]`
        - JSON-instead-of-SSE upstream → wrapped into one-shot SSE (jsonToSse)
                   │
                   ▼
        Next.js proxy streams body through untouched (SSE-safe headers)
                   │
                   ▼
 OpenCode parses SSE chunks, executes tool calls, loops with `tool` results
```

### Lifecycle of a tool-calling round (concrete)

1. OpenCode sends `messages` + `tools:[{type:"function", function:{...}}]`, `tool_choice:"auto"`.
2. Provider passes everything through (only normalizing message shapes, never touching tool
   semantics) → upstream returns `finish_reason:"tool_calls"` with `tool_calls[{id,type,function}]`.
3. Provider rewrites only `model` → OpenCode receives a standard OpenAI tool-call response.
4. OpenCode executes the tool locally, appends
   `{role:"assistant", tool_calls:[...]}` + `{role:"tool", tool_call_id, content}` and re-requests.
5. `sanitizeMessages()` passes both natively → upstream sees a valid transcript and answers in text.
   This exact loop is proven by `scripts/test-provider-tools.py` cases T1–T3 (18/18 PASS).

## 6. Architecture diagram (components)

```
┌──────────────────────────── Z.ai Preview Chat sandbox ────────────────────────────┐
│                                                                                    │
│  platform edge ──► Caddy :81 ──► Next.js dev server :3000 ──► glm-provider :3040   │
│                    (Caddyfile)   (bun run dev)               (bun --hot index.ts)  │
│                                        │                            │              │
│                        src/app/api/provider/[...path]/route.ts                      │
│                        src/app/api/provider/config/route.ts    │  z-ai-web-dev-sdk │
│                        + Arabic RTL UI (page.tsx + 7 components)│  (singleton,      │
│                                        │                        │   self-healing)   │
│                                        ▼                        ▼                   │
│                                 Prisma db (UI)         /etc/.z-ai-config ──► internal-api.z.ai/v1
│                                                                                  ▲
│  boot: .zscripts/dev.sh ──► bun install, db:push, Next.js, ──► unseal key ──► start mini-services
└────────────────────────────────────────────────────────────────────────────────────┘
```

## 7. What is verifiably true vs assumed

- **Verified:** all endpoint paths, ports, headers, clamping, retry policies, tool passthrough,
  SSE behavior (source code + 18/18 + 8/8 test batteries + live 200 responses, latest 2026-11-05).
- **Verified by observation:** upstream model = account's model (`served_model: glm-4-plus` in
  logs/responses); platform proxy chain (Caddyfile + route handlers + public URL works).
- **NOT VERIFIED:** official Z.ai documentation of the preview-URL routing chain (the Caddyfile
  is present in the sandbox and matches observed behavior, but the platform edge is a black box);
  upstream quotas/limits beyond `max_tokens ≤ 98304`.

Continue to `TECHNICAL_ARCHITECTURE.md` for the protocol-level detail.
