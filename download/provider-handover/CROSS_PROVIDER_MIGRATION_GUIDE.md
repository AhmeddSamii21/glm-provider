# CROSS_PROVIDER_MIGRATION_GUIDE.md
> Document 8 of 9 · How to reproduce this project on ANOTHER AI provider's Preview Chat
> environment (different infrastructure, runtime, API format, or deployment mechanism).
>
> Read `PROJECT_OVERVIEW.md` + `TECHNICAL_ARCHITECTURE.md` first. This guide is
> provider-independent; the companion `REUSABLE_PROVIDER_TEMPLATE.md` contains the fill-in code.

---

## A. Portable core (copy these ideas — they carry no Z.ai coupling)

The following survived review as **fully provider-independent** (proven by the fact that none of
them import or reference any Z.ai artifact):

1. **OpenAI-compatible HTTP server** — `POST /v1/chat/completions`, `GET /v1/models`,
   `GET /health`, `GET /`; OpenAI-shaped errors (`{"error":{"message","type","param","code"}}`);
   CORS with `*` + preflight 204; 404/500 in OpenAI shape too.
2. **Payload normalization pipeline** — model normalize; messages sanitize (never throw);
   numeric-param allowlist; `max_tokens` clamp to the upstream's real ceiling; explicit
   `stream` flag copy.
3. **Native tool-calling passthrough** — `tools`/`tool_choice`/`parallel_tool_calls` forward;
   assistant `tool_calls` + `tool` role messages preserved natively; ids untouched. (Requires the
   new upstream to speak native tool calling — see checklist D1.)
4. **SSE machinery** — chunk-boundary-safe line rewriting (`{stream:true}` decode + leftover
   buffer + `flush()`), per-`data:`-line safe JSON.parse with fall-back-to-original-line,
   `[DONE]` preserved, `served_model` transparency, JSON→one-shot-SSE wrapper.
5. **Retry/self-heal policy** — 429 → single retry after ~1.2 s; upstream-auth error → drop the
   upstream client singleton (force credential re-read) and retry once.
6. **Two-layer topology** — tiny protocol service on a private port + a thin public proxy route
   (catch-all, body buffered / response streamed, abort propagation, OpenAI-shaped 502).
7. **Key scheme** — one client-facing key; `Authorization: Bearer` or `X-Api-Key`;
   timing-safe compare; fail-fast on missing key; possession-gated config endpoint;
   mask + fingerprint for display.
8. **Sealed-secret persistence pattern** — ciphertext committed, decryption material derived from
   a platform-managed file, boot hook restores plaintext, idempotent + fail-safe (A–E battery).
9. **OpenCode configuration** — `@ai-sdk/openai-compatible` + `tool_call:true` + limits +
   `small_model` (see `OPENCODE_INTEGRATION.md` §2).
10. **Acceptance batteries** — the three Python/Bash suites port verbatim (only the base URL and
    `.env` path change).

## B. Provider-specific adapter (everything you must change)

| # | Concern | In this project (Z.ai) | On another provider |
|---|---------|------------------------|---------------------|
| B1 | Upstream client | `z-ai-web-dev-sdk` (`ZAI.create()` → `zai.chat.completions.create`) | The target provider's SDK or raw HTTP client. Must support: non-stream JSON, SSE stream (`ReadableStream` or equivalent), native `tools`, and a resettable credential singleton |
| B2 | Credential source | `/etc/.z-ai-config` (platform file, fields `baseUrl/apiKey/chatId/token/userId`) | Whatever the platform gives: an env var, a metadata file, an instance-role endpoint. Must be re-readable at runtime (for self-heal) |
| B3 | Upstream API shape | OpenAI-like already (native tools, `thinking:{type}`) | If the upstream is NOT OpenAI-shaped, you add a translate layer between `buildPayload()` and the client — keep the port boundary exactly at `buildPayload`/`buildNonStreamResponse`/`sseRewriteStream` |
| B4 | Upstream limits | `max_tokens ≤ 98304` (error 1210), account-served model (→ `served_model`) | Look up the real ceiling + served-model behavior; adjust `MAX_OUTPUT_TOKENS` and whether rewriting is needed |
| B5 | Runtime | Bun 1.3.14 (`Bun.serve`) | Any HTTP runtime with streaming responses (Node `fetch`/`express`, Deno, Python FastAPI, Go…). The template shows the Bun version; the protocol layer is portable prose |
| B6 | Private port | 3040 (0.0.0.0) | Any free port; check the platform's listening policy |
| B7 | Public exposure | Preview URL → Caddy :81 → Next.js :3000 → route handler → :3040 | Whatever exposes an HTTPS URL: platform edge → your app port. You need **(a)** a catch-all HTTP route that can stream responses and **(b)** a way to map `/<prefix>/*` → private port |
| B8 | Preview URL | `https://preview-chat-<chat-id>.space-z.ai` | The platform's documented public URL; verify it survives restarts and passes SSE unbuffered |
| B9 | Boot lifecycle | platform runs `.zscripts/dev.sh` (dev) / `.zscripts/start.sh` (packaged) | Find the platform's boot hook (start script, dev command, container CMD). The hook must run **before** the service starts: unseal key → then start service |
| B10 | Persistence | git-tracked files + `/etc/.z-ai-config` survive re-provision; everything else wiped | Classify the platform's storage: what survives restarts? (git? volumes? env vars? nothing?) Then choose: sealed blob vs volume vs platform secret store |
| B11 | Secret source for KEK | `apiKey` field of `/etc/.z-ai-config` | Any platform-managed value that survives re-provisioning but is not in your repo (env var injected at boot, metadata endpoint, mounted secret). If **nothing** survives except your repo, you cannot auto-restore a secret — fall back to a documented manual step (paste key into UI/env once) |
| B12 | Process supervision | `bun --hot` + boot script + manual restart command | Platform supervisor or your own disown/nohup; document the exact restart command |
| B13 | Test URLs | `localhost:3040` + the fixed preview URL | Your equivalents in the three scripts |

## C. Migration procedure (step-by-step, minimal rewrite)

**Phase 0 — compatibility (checklist D).** Confirm every D-item; abort and redesign if D1 (native
tools) or D4 (streaming) is unsupported.

**Phase 1 — upstream probe (do this FIRST, before porting anything).**
Port `scripts/test-upstream-tools.ts` + `test-upstream-extra-params.ts` to the new platform's
SDK and run inside the sandbox:
- T1 non-stream tool call → native `tool_calls`?
- T2 native multi-turn transcript accepted?
- T3 streaming tool fragments?
- P1/P2 extra params?
Record results; they decide B3/B4 and whether the whole architecture applies.

**Phase 2 — core service.** Copy `mini-services/glm-provider/index.ts` and:
1. Replace the import + `getZAI()`/`resetZAI()` with the new upstream client (keep the singleton
   + reset semantics).
2. Adjust `MODEL_ID`, `MAX_OUTPUT_TOKENS`, clamp behavior, and (if the upstream is honest about
   model IDs) simplify or drop the model rewrite — keep `served_model` anyway; it cost one line
   and saved hours of debugging here.
3. Keep everything else byte-for-byte: sanitize/buildPayload/error classes/SSE machinery/auth.
4. Add the fail-fast `loadApiKey()`; wire the `.env` path to your layout.

**Phase 3 — public exposure.** Add the catch-all proxy route on the platform's app server
(port the 98-line route handler; it is framework-agnostic logic: join path+query, allowlist 5
headers, buffer request, stream response, 502 OpenAI shape) and map the public prefix
`/api/provider/v1/*` → private port. Verify SSE survives the platform edge (check D5).

**Phase 4 — secrets.** Implement `seal`/`unseal` with the B11 source, wire the unseal hook into
the boot script (B9), then run the A–E battery (port `audit-persistence.sh`).

**Phase 5 — client wiring.** Fill the OpenCode config (`OPENCODE_INTEGRATION.md` §2) with the new
public URL + key env var.

**Phase 6 — acceptance.** Run in order: `/health` · 401 negative · `test-provider-tools.py`
(18 checks) · `verify-final.py` (8 checks) · `audit-provider-matrix.py` (15 capabilities —
finish the unverified M-cases) · one real `opencode run` with tool use · one forced
re-provision/restart + re-verify. Only then declare parity.

**Phase 7 — docs.** Regenerate the fingerprint values and URLs in your copies of
`SECURITY_AND_PERSISTENCE.md` §5 and `TESTING_AND_VERIFICATION.md` §2 (they are the two places
with environment-specific facts).

## D. Compatibility checklist (verify BEFORE migrating)

**Upstream API**
- [ ] D1 Native OpenAI tool calling accepted end-to-end (`tools`, `tool_choice`, assistant
      `tool_calls` replay, `tool` role messages) — **hard requirement** for this architecture
- [ ] D2 SSE streaming with `data:` lines and a terminator (`[DONE]` or translatable)
- [ ] D3 Documented `max_tokens`/context ceiling (for the clamp)
- [ ] D4 Non-stream JSON responses in a parseable shape (for the fallback paths)
- [ ] D5 Error responses carry a status + body you can map to OpenAI error shape
- [ ] D6 Credentials re-readable at runtime (self-heal) or acceptably static

**Environment**
- [ ] D7 A runtime with HTTP + streaming responses available in the sandbox
- [ ] D8 A stable private port reachable from the app server via localhost
- [ ] D9 Public HTTPS URL that (a) survives restarts, (b) does not buffer SSE, (c) allows
      `Authorization` headers through, (d) supports OPTIONS preflight or your client needs none
- [ ] D10 A boot hook that runs your commands before/while services start
- [ ] D11 A persistence class for the secret: git-tracked ciphertext + platform secret (this
      project's way), a real volume, a platform secret store, or an accepted manual step
- [ ] D12 `git` available for the sealed blob + batteries to survive re-provisioning

**Client**
- [ ] D13 OpenCode (or target client) installable with `@ai-sdk/openai-compatible`
- [ ] D14 Client can reach the public URL from where it runs (network egress allowed)

**Operational**
- [ ] D15 Rate-limit behavior understood (does the quota reset? does re-provisioning reset it?
      — this project's episode says account-level, not sandbox-level, but that is platform lore,
      not documentation)

> If any of D1/D2/D7/D8/D9 fails, this exact architecture does not apply as-is: D1 failure means
> you need a text-protocol shim (major redesign); D2/D9 failure means no real streaming (major
> UX loss); D7/D8 failure means the two-layer split must collapse into one process.
