# TOOL_CALLING_PROTOCOL.md
> Document 5 of 9 · The native tool-calling contract — how this project keeps the OpenAI
> tool-calling protocol byte-faithful in both directions, with the actual implementation and the
> tests that prove it.

---

## 0. Design invariant

> *"Upstream speaks NATIVE OpenAI tool-calling (verified against the backend): forward
> `tools`/`tool_choice` and preserve assistant `tool_calls` + `tool` role messages untouched —
> **never rewrite them into prose notes**."*
> — header docstring, `mini-services/glm-provider/index.ts` (lesson #5)

This invariant was not an assumption: it was **probed first** (`scripts/test-upstream-tools.ts`
against the raw SDK, before the provider implemented it) and then locked in by tests.

## 1. Upstream capability evidence (probed 2026-10-28, `test-upstream-tools.ts`)

| Probe | Payload | Confirmed result |
|-------|---------|------------------|
| T1 | `tools:[read_file]`, `tool_choice:"auto"`, non-stream | upstream returns native `tool_calls[{id,type,function:{name,arguments}}]` |
| T2 | multi-turn: user → assistant `{content:null, tool_calls:[call_probe_1]}` → `{role:"tool", tool_call_id:"call_probe_1", content:"sandbox-host-12345"}` | upstream accepts the **native transcript** and answers using the tool result |
| T3 | same as T1 with `stream:true` | upstream emits SSE chunks whose deltas contain native `tool_calls` fragments |
| P1 (`test-upstream-extra-params.ts`) | `parallel_tool_calls:true`, `stream_options:{include_usage:true}` | **ACCEPTED** (hence forwarded by the provider) |
| P2 | `stream_options` on a streaming call | accepted; usage appears in stream |

## 2. Request side — `sanitizeMessages()` (index.ts 160–213)

Rules (each branch verbatim-informed, never throwing):

```ts
// Assistant messages with tool_calls pass through NATIVELY so the
// upstream model sees a valid OpenAI tool-calling transcript.
if (role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
  out.push({ role: "assistant",
             content: content ? content : null,   // null content is REQUIRED shape
             tool_calls: m.tool_calls });          // ids/types/function/arguments untouched
  continue;
}

// Native tool result message (OpenAI format) — preserve tool_call_id.
if (role === "tool") {
  if (!content.trim()) continue;                   // empty results dropped
  const tm = { role: "tool", content };
  if (typeof m.tool_call_id === "string" && m.tool_call_id) tm.tool_call_id = m.tool_call_id;
  else if (typeof m.name === "string" && m.name)   tm.name = m.name;      // fallback linkage
  out.push(tm);
  continue;
}

// Legacy "function" role — upstream has no native support; graceful text conversion.
if (role === "function") {
  out.push({ role: "user", content: `[${m.name || m.tool_call_id || "tool"} result]\n${content}` });
  continue;
}
```

Complete behavior matrix:

| Incoming message | Outgoing |
|---|---|
| `system` / `user` / plain `assistant` | passed as `{role, content}`; empty content **skipped** |
| `assistant` with `tool_calls` | passed natively: `content` (or `null`), `tool_calls` array verbatim |
| `tool` | `{role:"tool", content, tool_call_id}` (or `name` if no id); empty dropped |
| `function` (legacy) | downgraded to user text `"[<name> result]\n<content>"` |
| unknown role with content | coerced to `user` |
| malformed entries / non-array / throws | swallowed — function **never throws** (nested try/catch) |

`extractText()` (130–150) guarantees `content` is always a plain string for the sanitize step:
handles string, number, boolean, array of parts (`{text}` objects joined with `\n`), and objects
(JSON-serialized). Tool-call structures inside assistant messages bypass `extractText`
entirely — only `content` is flattened; `tool_calls` is the original object.

**What is deliberately NOT done:** tool calls are not converted to `"[assistant wanted to run
X]"` notes, ids are not regenerated, `arguments` strings are not re-serialized. This is exactly
the failure mode the project was built to avoid (the pre-provider sandbox agent used to inline
tool results as prose, which upstream models then treated as user text).

## 3. Request side — parameter forwarding (`buildPayload`, index.ts 242–255)

```ts
if (Array.isArray(body?.tools) && body.tools.length > 0)      payload.tools = body.tools;
if (body?.tool_choice !== undefined && body?.tool_choice !== null) payload.tool_choice = body.tool_choice;
// Accepted by upstream (probed 2026-10-28) and emitted by OpenCode's AI SDK.
if (typeof body?.parallel_tool_calls === "boolean")            payload.parallel_tool_calls = body.parallel_tool_calls;
if (body?.stream_options && typeof body.stream_options === "object") payload.stream_options = body.stream_options;
```

- `tools` array is forwarded **by reference after JSON parse** — no schema validation, no
  renaming, no filtering. Any OpenAI-style function schema (including OpenCode's AI-SDK-shaped
  ones) passes through; matrix case "M6-9 OpenCode-shaped tool schemas pass through" proves
  acceptance.
- `tool_choice` accepts all OpenAI forms: `"auto"`, `"none"`, `"required"`, or
  `{type:"function", function:{name}}` — all forwarded as-is.

## 4. Response side — non-stream

`buildNonStreamResponse()` keeps the upstream `choices` array **intact** — including
`message.tool_calls`, `finish_reason:"tool_calls"`, ids, and raw `arguments` strings. Only two
fields are touched: `model` (→ requested ID) and the added `served_model`. When upstream returns
an unexpected shape, the synthesized fallback has NO tool fields (it cannot invent them), which
keeps the OpenAI contract honest.

## 5. Response side — streaming tool-call events

Upstream streams native fragments, e.g.:

```
data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_x","type":"function","function":{"name":"read_file","arguments":""}}]}}]}
data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"path\":"}}]}}]}
...
data: {"choices":[{"finish_reason":"tool_calls"}]}
data: [DONE]
```

`sseRewriteStream()` (index.ts 454–512) is the **only** thing between upstream and OpenCode:

1. Buffers decoded bytes and splits on `\n` — **partial JSON lines survive chunk boundaries**
   (`decoder.decode(chunk, {stream:true})` + leftover-buffer + `flush()`).
2. For each complete line: if it does not start with `data:` → passthrough. If `data: [DONE]` →
   passthrough. Otherwise `JSON.parse`; on **failure return the original line** (a corrupt chunk
   must never kill the stream).
3. On success: record `parsed.model` into `lastServed`, set `parsed.served_model = lastServed`,
   `parsed.model = modelRequested`, re-serialize. **`choices[*].delta.tool_calls` is never
   inspected or modified** — fragments reach OpenCode exactly as upstream produced them.
4. Transform-level exceptions log and enqueue the raw chunk (stream must not die).

Client-side accumulation (OpenCode's AI SDK or the test suite) then concatenates `arguments`
fragments into valid JSON — matrix M5 checks "fragments accumulate to valid JSON" +
"finish_reason=tool_calls + [DONE]" + "all chunks model-rewritten".

## 6. The full protocol loop this supports

| Capability | Mechanism | Proof |
|---|---|---|
| Single tool call | native passthrough in/out | suite T1 (7 checks) |
| Tool result fed back → continuation | `tool` role preserved with `tool_call_id` | suite T2; matrix M4 |
| **Multiple tool calls in one response** | upstream returns ≥2 `tool_calls`; ids verified unique | matrix M3a |
| **Two tool calls + two results in history** | transcript preserved natively | matrix M3b |
| Consecutive tool rounds (agentic loop) | sanitize keeps every round's ids aligned | matrix M10 (2 rounds) |
| Parallel tool calls | `parallel_tool_calls` forwarded | probe P1 + matrix M3a |
| Streaming tool calls | fragment passthrough + model rewrite | suite T3 (5 checks); matrix M5 |
| Tool errors as results | `{role:"tool"}` with error text → model recovers, 200 text | matrix M11 |
| Large tool outputs (~12 KB) | content preserved verbatim | matrix M12 |
| OpenCode-shaped schemas | forwarded unmodified | matrix M6-9 |
| Legacy `function` role | graceful text downgrade (never breaks old clients) | sanitize branch |

## 7. Known protocol limitations (honest list)

- `finish_reason` values other than `stop`/`tool_calls` (e.g. `length`, `content_filter`) are
  passed through as-is but were not individually asserted by any test — behavior is upstream's.
- `tool_choice: {type:"allowed_tools", ...}` (newer OpenAI shapes) was never tested — UNKNOWN.
- Image/multimodal content parts are flattened to text by `extractText` (only `p.text` kept) —
  a tool workflow relying on vision parts would lose them. Not exercised by any test.
- Upstream regenerated ids: no test asserts upstream preserves client-supplied assistant
  `tool_calls[*].id` values on re-request; T2/M3b only prove the transcript is *accepted* and
  acted upon.
