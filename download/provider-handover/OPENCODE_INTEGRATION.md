# OPENCODE_INTEGRATION.md
> Document 4 of 9 · Exact, sanitized OpenCode integration requirements.
> Extracted from the two committed configs `scripts/opencode-e2e/opencode.json` (local) and
> `scripts/opencode-e2e-public/opencode.json` (public), plus verified live behavior.

---

## 1. Integration requirements at a glance

| Requirement | Value | Why |
|-------------|-------|-----|
| OpenCode provider npm package | `@ai-sdk/openai-compatible` | OpenCode loads the provider through the Vercel AI SDK's OpenAI-compatible layer; that package speaks `POST <baseURL>/chat/completions` with native tools + SSE |
| `baseURL` (inside sandbox) | `http://localhost:3040/v1` | Direct to the Bun mini-service, skips the Next.js hop |
| `baseURL` (from anywhere) | `https://<preview-host>/api/provider/v1` | Through the public preview URL + Caddy + Next.js catch-all proxy. **Note:** the proxy already maps `…/api/provider/v1/*` → `:3040/<same path>`, and the AI SDK appends `/chat/completions` to the baseURL — so the baseURL must end at `/api/provider/v1` |
| Model ID | `glm-5.3-flash` | Any string works (normalized, lowercased); responses always carry back exactly what you requested (`model`), with the upstream reality in `served_model` |
| API key | The `PROVIDER_API_KEY` value; config supports `{env:VAR}` expansion | Sent as `Authorization: Bearer <key>` by the AI SDK; provider also accepts `X-Api-Key` |
| `tool_call` | **`true` — required** | See §3 |
| `limit.context` | `128000` | Matches what the upstream account model tolerates (as configured; see §6 UNKNOWN note) |
| `limit.output` | `98304` | Hard upstream maximum — values above are clamped by the provider anyway, but declaring it makes OpenCode budget correctly |
| `small_model` | same provider/model | OpenCode uses it for titles/summaries; routing it to the same endpoint avoids surprise calls to a nonexistent default provider |
| Streaming | works out of the box (`stream:true` → real SSE, `data: [DONE]`) | No extra OpenCode option needed |
| Tool calling | native OpenAI `tools`/`tool_choice` passthrough | No extra OpenCode option needed beyond `tool_call: true` |

## 2. Sanitized reusable OpenCode configuration

### Variant A — client inside the sandbox (lowest latency, one hop less)

```json
{
  "$schema": "https://opencode.ai/config.json",
  "model": "glm-provider/glm-5.3-flash",
  "small_model": "glm-provider/glm-5.3-flash",
  "provider": {
    "glm-provider": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "GLM Provider",
      "options": {
        "baseURL": "http://localhost:3040/v1",
        "apiKey": "{env:PROVIDER_API_KEY}"
      },
      "models": {
        "glm-5.3-flash": {
          "name": "GLM 5.3 Flash",
          "tool_call": true,
          "limit": { "context": 128000, "output": 98304 }
        }
      }
    }
  }
}
```

### Variant B — client anywhere (public preview URL)

```json
{
  "$schema": "https://opencode.ai/config.json",
  "model": "glm-provider/glm-5.3-flash",
  "small_model": "glm-provider/glm-5.3-flash",
  "provider": {
    "glm-provider": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "GLM Provider",
      "options": {
        "baseURL": "https://<YOUR-PREVIEW-HOST>/api/provider/v1",
        "apiKey": "{env:PROVIDER_API_KEY}"
      },
      "models": {
        "glm-5.3-flash": {
          "name": "GLM 5.3 Flash",
          "tool_call": true,
          "limit": { "context": 128000, "output": 98304 }
        }
      }
    }
  }
}
```

(The original public variant used the real host
`preview-chat-91914441-0e75-4bb9-82da-ed8f3bd1fa80.space-z.ai`; replace `<YOUR-PREVIEW-HOST>`
with your environment's equivalent.)

**Key handling rules:**
- `{env:PROVIDER_API_KEY}` is expanded by OpenCode from the process environment — the key never
  sits in the config file. A literal string also works but is not recommended.
- The key is validated with a timing-safe compare by the provider; wrong/missing → OpenAI-shaped
  `401 {"error":{"code":"invalid_api_key"}}`.
- CORS is `*` on both layers, so even browser-based OpenCode-like clients work against the
  public URL.

## 3. Why `tool_call: true` is important

`tool_call` is the flag OpenCode's provider schema uses to decide whether the model entry
supports native function calling. With it set:

- OpenCode sends its built-in tools (Read/Glob/Bash/Write/Edit/…) as native OpenAI `tools` arrays
  on every request and expects `tool_calls` back (`finish_reason:"tool_calls"`).
- The provider forwards `tools`/`tool_choice` **untouched** and preserves tool-call structures in
  both directions (see `TOOL_CALLING_PROTOCOL.md`) — verified end-to-end by the 18-check suite,
  including streaming tool-call fragments and multi-round tool loops (matrix M10).

With it **disabled** (or omitted), OpenCode treats the model as text-only. The expected effect is
that OpenCode stops advertising function tools to the model and falls back to prompting for
plain-text tool usage (or disables agentic tool use entirely), i.e. you lose the agentic
Read/Bash/Edit loop that makes OpenCode useful. **Exact degradation behavior in the current
OpenCode build: NOT VERIFIED** (the flag was never disabled in this project's tests — it was
correct from the first committed config). If you omit it, re-run the tool suite (§5) and expect
failures like the model never returning `tool_calls`.

There is a second, provider-side requirement that pairs with it: the upstream must accept native
tool fields — proven in advance by `scripts/test-upstream-tools.ts` (T1: non-stream tool call; T2:
native multi-turn transcript; T3: streaming raw chunk shapes). If your target provider's upstream
does NOT support native tools, you must implement a text-protocol shim instead — that is a
fundamentally different design (this project explicitly rejects rewriting tool calls into prose
notes; it is lesson #5 in the `index.ts` header).

## 4. What the provider guarantees to OpenCode (compatibility contract)

| OpenCode behavior | Provider response | Verified by |
|---|---|---|
| Sends `max_tokens: 128000` (its default) | clamped to 98304, logged; request succeeds | suite check via M15; worklog V2 |
| Sends `model: "GLM-5.3-FLASH"` (any case) | normalized; echoes back requested ID | worklog V2 |
| Streams (SSE) | real token streaming, `model` rewritten per chunk, `data: [DONE]` terminator | verify-final check 6; T3 |
| Parallel tool calls (`parallel_tool_calls`) | forwarded when boolean | upstream probe P1 accepted |
| `stream_options: {include_usage:true}` | forwarded; usage appears in stream | probe P2 |
| Cancels a generation | abort propagates proxy→upstream (`signal: req.signal`) | code path; abort → 502 shape only if client sees it |
| Sends huge tool outputs (~12KB `tool` messages) | preserved verbatim | matrix M12 (~12KB marker found) |
| Sends tool errors back as tool results | accepted, model continues gracefully with 200 text | matrix M11 |
| Invalid key | OpenAI-shaped 401, never a crash | R1, M14, verify-final 5 |
| Mini-service down | OpenAI-shaped 502 `provider_unreachable` with restart hint | worklog V-path |

## 5. Post-integration acceptance battery (copy into your migration)

```bash
# 1. model list (no auth by design)
curl -s https://<YOUR-PREVIEW-HOST>/api/provider/v1/models

# 2. auth negative
curl -s -X POST https://<YOUR-PREVIEW-HOST>/api/provider/v1/chat/completions \
  -H "Content-Type: application/json" -d '{"model":"glm-5.3-flash","messages":[{"role":"user","content":"hi"}]}'
# expect: 401 invalid_api_key

# 3. full 18-check tool suite (reads the key from mini-services/glm-provider/.env)
python3 scripts/test-provider-tools.py https://<YOUR-PREVIEW-HOST>/api/provider/v1
# expect: 18/18 PASS (T2 is stochastic; one re-run is acceptable, see TESTING doc)

# 4. real OpenCode smoke test
export PROVIDER_API_KEY=<key>
opencode run "list the files in the current directory using your tools" --format json \
  | python3 scripts/extract-oc-events.py /dev/stdin
# expect: tool-call events present + final text
```

## 6. UNKNOWN / NOT VERIFIED for OpenCode specifically

- `limit.context: 128000` is the configured value; the upstream's true context ceiling was never
  probed to exhaustion — treat 128000 as the **declared** budget, not a measured one.
- Exact OpenCode behavior when `tool_call: false`: NOT VERIFIED (§3).
- Behavior under OpenCode versions other than the one used in this environment (config schema
  `$schema: https://opencode.ai/config.json` as of 2026-10): UNKNOWN.
- `reasoning`/`thinking` UI switches of OpenCode were not exercised; the provider accepts
  `thinking:{type}` and forwards `enabled|disabled` (default disabled) — tested only via curl.
