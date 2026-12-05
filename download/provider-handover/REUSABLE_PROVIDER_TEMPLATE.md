# REUSABLE_PROVIDER_TEMPLATE.md
> Document 9 of 9 · Fill-in template for future integrations.
> Every `‹…›` marker is a substitution point. The code is derived from the verified
> implementation; keep the protocol sections unchanged unless the upstream forces you otherwise.

---

## 0. Substitution table

| Marker | Meaning | This project's value |
|--------|---------|----------------------|
| `‹PROVIDER_NAME›` | slug used in OpenCode config + service dir | `glm-provider` |
| `‹MODEL_ID›` | public model ID clients request | `glm-5.3-flash` |
| `‹PRIVATE_PORT›` | internal service port | `3040` |
| `‹PUBLIC_BASE›` | public URL prefix mapped to the service | `https://<preview-host>/api/provider/v1` |
| `‹MAX_OUTPUT›` | upstream hard ceiling | `98304` |
| `‹UPSTREAM_CLIENT›` | SDK/HTTP client for the upstream | `z-ai-web-dev-sdk` |
| `‹CREDENTIAL_SOURCE›` | platform-managed secret source | `/etc/.z-ai-config` (apiKey field) |
| `‹SEAL_LABEL›` | domain-separation string for KEK | `glm-provider-seal-v1` |
| `‹OPENCODE_PKG›` | OpenCode provider npm package | `@ai-sdk/openai-compatible` |

---

## 1. Service skeleton — `mini-services/‹PROVIDER_NAME›/index.ts`

> Protocol-critical sections (A–E) are included verbatim-in-shape from the working
> implementation. Only the `‹ADAPTER›` block changes per provider.

```ts
/**
 * ‹PROVIDER_NAME› — OpenAI-compatible provider for ‹MODEL_ID›
 * Hard-won lessons to re-verify on the new upstream:
 *  - Does it serve a different model than requested? → keep model rewrite + served_model.
 *  - What is its real max output tokens?          → set ‹MAX_OUTPUT› and clamp.
 *  - Does it need the stream flag copied?         → copy it explicitly anyway.
 *  - Does it speak NATIVE OpenAI tool calling?    → probe first (see §6); if yes, passthrough.
 */

import { readFileSync } from "node:fs";
import path from "node:path";

const PORT = ‹PRIVATE_PORT›;
const MODEL_ID = "‹MODEL_ID›";
const MAX_OUTPUT_TOKENS = ‹MAX_OUTPUT›;

/* ---- key loading: env → <cwd>/.env → <cwd>/mini-services/‹PROVIDER_NAME›/.env; fail-fast */
function loadApiKey(): string { /* identical to project index.ts lines 37–55 */ }
const API_KEY = loadApiKey();
if (!API_KEY) { console.error("[fatal] key missing — refusing to start"); process.exit(1); }

/* ---- ‹ADAPTER› upstream client singleton + self-heal ---------------------------- */
let upstreamClient: any = null;
async function getClient(): Promise<any> {
  if (!upstreamClient) upstreamClient = await /* ‹UPSTREAM_CLIENT› create, reading ‹CREDENTIAL_SOURCE› */;
  return upstreamClient;
}
function resetClient(): void { upstreamClient = null; }   // called on upstream auth errors

/* ---- CORS + OpenAI error shapes ------------------------------------------------- */
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Api-Key, X-Request-Id",
  "Access-Control-Expose-Headers": "Content-Type, X-Request-Id",
  "Access-Control-Max-Age": "86400",
};
function openAIError(status: number, message: string, code?: string, type?: string): Response { /* as project */ }

/* ---- A. message sanitizer — NEVER throws; native tool passthrough --------------- */
/* extractText(): flatten string/parts/object → text                                  */
/* sanitizeMessages():                                                                */
/*   assistant+tool_calls → { role:"assistant", content: content||null, tool_calls }  */
/*   tool                → { role:"tool", content, tool_call_id|name }                */
/*   function (legacy)   → user text "[name result]\n…"                               */
/*   system/user/assistant plain → passthrough (skip empty); unknown → user           */

/* ---- B. payload builder ---------------------------------------------------------- */
function buildPayload(body: any) {
  const modelRequested = /* lowercase/trim body.model, default MODEL_ID */;
  const payload: any = {
    model: modelRequested,
    messages: sanitizeMessages(body?.messages),
    stream: body?.stream === true,
    /* ‹ADAPTER›: upstream-specific always-on fields (project: thinking:{type}) */
  };
  if (Array.isArray(body?.tools) && body.tools.length > 0)  payload.tools = body.tools;
  if (body?.tool_choice != null)                            payload.tool_choice = body.tool_choice;
  if (typeof body?.parallel_tool_calls === "boolean")       payload.parallel_tool_calls = body.parallel_tool_calls;
  if (body?.stream_options && typeof body.stream_options === "object") payload.stream_options = body.stream_options;
  for (const k of ["temperature","top_p","presence_penalty","frequency_penalty"] as const) {
    const n = toFiniteNumber(body?.[k]); if (n !== null) payload[k] = n;
  }
  const rawMax = body?.max_tokens ?? body?.max_completion_tokens;
  /* … clamp Math.round → [1, MAX_OUTPUT_TOKENS], log the clamp … */
  return { payload, modelRequested };
}

/* ---- C. upstream call: 429 retry once (1.2s) + auth-error reset+retry once ------- */
async function callUpstream(payload: any, tag: string) { /* identical policy to project 358–396 */ }

/* ---- D. response shaping --------------------------------------------------------- */
/* buildNonStreamResponse(): keep choices intact; served_model=real; model=requested;  */
/*   synthesize minimal OpenAI shape if upstream is weird                              */
/* jsonToSse(): wrap JSON as "data: {...}\n\n" + "data: [DONE]\n\n"                    */
/* sseRewriteStream(): TransformStream; {stream:true} decode; line buffer + flush();   */
/*   rewrite ONLY data: lines via JSON.parse (fail→original line); [DONE] untouched;   */
/*   never throw across the stream                                                     */

/* ---- E. auth ---------------------------------------------------------------------- */
/* extractClientKey: Bearer | X-Api-Key; keysMatch: length + crypto.timingSafeEqual    */

Bun.serve({
  port: PORT, hostname: "0.0.0.0",
  async fetch(req) {
    /* OPTIONS→204+CORS; GET / → serviceInfo; GET /health; GET /v1/models (open);
       POST /v1/chat/completions → auth → 400 checks → buildPayload → callUpstream →
       stream decision tree (ReadableStream → rewrite | JSON → jsonToSse | else JSON);
       404 OpenAI-shape; catch-all 500.  — identical to project 660–698 */
  },
});
```

`package.json`:
```json
{ "name": "‹PROVIDER_NAME›", "version": "1.0.0", "private": true, "type": "module",
  "scripts": { "dev": "bun --hot index.ts", "start": "bun index.ts" } }
```
(Runtime B: if not Bun, translate §1's `Bun.serve` body to your framework; the five protocol
sections A–E are runtime-independent pseudocode-by-example — port them 1:1.)

## 2. Public proxy — `src/app/api/‹PROVIDER_NAME›/[...path]/route.ts`

Port the 98-line handler unchanged except:
```ts
const UPSTREAM = "http://localhost:‹PRIVATE_PORT›";
// exports GET/POST/OPTIONS; allowlist headers authorization/x-api-key/content-type/accept/x-request-id;
// body: req.arrayBuffer(); response: new Response(upstream.body, …) with
// Cache-Control: no-cache,no-transform + X-Accel-Buffering: no; signal: req.signal;
// failure → 502 {"error":{"code":"provider_unreachable", …}}
```
Map `‹PUBLIC_BASE›/* → ‹PRIVATE_PORT›` on whatever edge the platform gives (Caddy/nginx/route).

## 3. Secret persistence kit

`scripts/seal-‹PROVIDER_NAME›-key.ts` — core (verbatim from project, swap the two sources):
```ts
const kek = createHash("sha256").update("‹SEAL_LABEL›:" + credentialFrom(‹CREDENTIAL_SOURCE›)).digest();
const iv = randomBytes(12);
const ct = Buffer.concat([cipher.update(providerKey,"utf8"), cipher.final()]);
writeFileSync(SEALED, JSON.stringify({ v:1, alg:"AES-256-GCM", iv:b64(iv), ct:b64(ct),
  tag:b64(cipher.getAuthTag()), fp: sha12(providerKey) }) + "\n", { mode: 0o644 });
```

`.zscripts/unseal-‹PROVIDER_NAME›-key.ts` — must implement, in order: read blob + credential →
decrypt (auth-tag fail → **exit 1, `.env` untouched**) → `fp` match check → idempotency (same fp
+ mode 600 → no-op) → atomic tmp+rename write, mode **600**. Paths resolved from
`import.meta.dir` (cwd-independent).

Boot hook (in the platform's start script, **before** services launch):
```sh
bun .zscripts/unseal-‹PROVIDER_NAME›-key.ts || echo "WARN: unseal failed — provider will fail fast"
```
Then run `scripts/audit-persistence.sh` (port the 5 cases A–E) before trusting it.

## 4. OpenCode config template

```json
{
  "$schema": "https://opencode.ai/config.json",
  "model": "‹PROVIDER_NAME›/‹MODEL_ID›",
  "small_model": "‹PROVIDER_NAME›/‹MODEL_ID›",
  "provider": {
    "‹PROVIDER_NAME›": {
      "npm": "‹OPENCODE_PKG›",
      "name": "‹Provider display name›",
      "options": {
        "baseURL": "‹PUBLIC_BASE›",
        "apiKey": "{env:PROVIDER_API_KEY}"
      },
      "models": {
        "‹MODEL_ID›": {
          "name": "‹Display name›",
          "tool_call": true,
          "limit": { "context": ‹CONTEXT_LIMIT›, "output": ‹MAX_OUTPUT› }
        }
      }
    }
  }
}
```
For in-sandbox clients use `"baseURL": "http://localhost:‹PRIVATE_PORT›/v1"`.

## 5. Upstream adapter matrix (what actually changes per provider)

| Upstream trait | Action |
|---|---|
| OpenAI-shaped + native tools (this project) | zero translate; only constants change |
| OpenAI-shaped, NO tools | keep server; add text-protocol shim in `buildPayload`/`buildNonStreamResponse` (major work; revisit architecture) |
| Non-OpenAI shape but native function calling | insert `translateRequest`/`translateResponse` between sections B↔C and C↔D; keep the public contract OpenAI |
| Honest model IDs | keep `served_model` passthrough (harmless, still diagnostic) |
| Different streaming format | convert to SSE in the adapter; `sseRewriteStream` stays the single public-SSE exit point |

## 6. Setup order (one page)

1. Probe upstream (tool calling / streaming / limits) inside the sandbox — record evidence.
2. Drop in §1 service; set constants; run `/health`, 401-negative, one chat, one stream.
3. Drop in §2 proxy; verify SSE through the **public** URL.
4. Seal the key (§3), wire the boot hook, run the A–E battery.
5. Fill §4 OpenCode config; set the env var; run the 18-check tool suite against `‹PUBLIC_BASE›`.
6. Run the 8-check security battery; then matrix M1–M15; then a real `opencode run` with tools.
7. Force a restart/re-provision and re-verify `/health` + fingerprint + chat 200.
8. Update `TESTING_AND_VERIFICATION.md` §2 equivalents with your date and results.

## 7. Anti-patterns this project explicitly avoids (do not reintroduce)

- Rewriting tool calls into prose notes (breaks the agentic loop).
- Serving with an empty key instead of refusing to start (caused the 401 storm).
- Reading `stream` from anywhere but the request body.
- Trusting the client's `model` string to match what serves (expose `served_model`).
- Buffering SSE responses at any layer (proxy must stream; `no-transform` + `X-Accel-Buffering: no`).
- Returning the full key from a config endpoint without proof of possession.
- Letting a JSON parse failure kill an SSE stream (fall back to the original line).
- Testing persistence only in theory — run the A–E battery and survive one real re-provision.
