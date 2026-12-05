# GLM-5.3-Flash Custom Provider — Project Handover

**Environment:** Z.ai Preview Chat sandbox (`/home/z/my-project`)
**Public endpoint (this instance):** `https://preview-chat-91914441-0e75-4bb9-82da-ed8f3bd1fa80.space-z.ai/api/provider/v1`
**Documentation date:** 2026-11-05 · **Status:** production-active since 2026-10-28

---

## What this project is

A **custom OpenAI-compatible API provider** built inside a Z.ai Preview Chat sandbox that lets
**OpenCode** (and any OpenAI-SDK client: Cline, Roo Code, curl, python-openai) use the sandbox
account's GLM model **with zero changes to the client**. It exposes standard
`/v1/chat/completions` + `/v1/models` endpoints with **real SSE streaming** and **native OpenAI
tool calling**, backed by a two-layer architecture:

```
OpenCode ──> https://<preview-url>/api/provider/v1   (public)
                │
                ▼
        Next.js catch-all proxy        src/app/api/provider/[...path]/route.ts
                │ (pure TCP pass-through, SSE-safe)
                ▼
        Bun mini-service :3040         mini-services/glm-provider/index.ts
                │ (OpenAI-compatible server, protocol adaptation)
                ▼
        z-ai-web-dev-sdk  ──>  internal Z.ai LLM endpoint
                               (account credential read from /etc/.z-ai-config)
```

Everything documented here was extracted from the **actual current source code, git history
(commits `cfbfc61..7f1d43c`), the project worklog (`worklog.md`), and recorded test runs** — not
from generic knowledge. Statements that could not be verified are explicitly marked
**NOT VERIFIED** or **UNKNOWN**.

## Document list and recommended reading order

| # | File | Purpose | Read order |
|---|------|---------|-----------|
| 0 | `README.md` | This file — orientation | 1st |
| 1 | `PROJECT_OVERVIEW.md` | Problem, motivation, request lifecycle, architecture diagram | 2nd |
| 2 | `TECHNICAL_ARCHITECTURE.md` | Runtime, endpoints, forwarding, SSE, auth, config, exposure | 3rd |
| 3 | `SOURCE_CODE_MAP.md` | Every file, entry points, boot scripts, line-level map of `index.ts` | 4th |
| 4 | `OPENCODE_INTEGRATION.md` | Exact OpenCode config, `tool_call: true`, sanitized examples | 5th |
| 5 | `TOOL_CALLING_PROTOCOL.md` | Native tool-calling contract, message rules, streaming fragments | 6th (core) |
| 6 | `SECURITY_AND_PERSISTENCE.md` | Key storage, AES-256-GCM sealing, boot-time unseal, re-provisioning | 7th |
| 7 | `TESTING_AND_VERIFICATION.md` | What passed / failed / never run — with evidence | 8th |
| 8 | `CROSS_PROVIDER_MIGRATION_GUIDE.md` | Portable core vs provider-specific adapter + checklist | 9th (action) |
| 9 | `REUSABLE_PROVIDER_TEMPLATE.md` | Fill-in template for a new provider's Preview environment | 10th (action) |

**If you are an AI agent tasked with reproducing this project elsewhere:** read
1 → 2 → 8 → 9 first (overview, architecture, migration guide, template), then use 3/5/6 as
reference while implementing, and 4 for client wiring, and 7 to build your own acceptance battery.

## Quick facts (verified)

| Fact | Value | Evidence |
|------|-------|----------|
| Service runtime | Bun 1.3.14, single-file TypeScript server | `mini-services/glm-provider/package.json` |
| Listen port | 3040 (0.0.0.0) | `Bun.serve({ port: 3040, hostname: "0.0.0.0" })` |
| Public model ID | `glm-5.3-flash` | `MODEL_ID` constant |
| Upstream actually served | account's own model (observed `served_model: glm-4-plus`) | provider responses |
| Upstream client | `z-ai-web-dev-sdk` 0.0.18 (reads `/etc/.z-ai-config`) | `package.json`, SDK |
| Max output tokens | 98304 (requests clamped into [1, 98304]) | upstream error 1210 + clamp code |
| Auth | `Authorization: Bearer <key>` or `X-Api-Key`, timing-safe compare | `index.ts` auth section |
| Key fingerprint (this deployment) | sha256 prefix `4daa3a418e77` — the key itself is **never** written here | `.env`, verification scripts |
| Streaming | true SSE, `data: [DONE]` terminated, model rewritten per chunk | `sseRewriteStream()` |
| Tool calling | native OpenAI `tools`/`tool_choice`/`tool_calls`/`tool` role passthrough | `sanitizeMessages()`, 18/18 test suite |
| Persistence mechanism | git-tracked AES-256-GCM sealed key + boot-time unseal hooks | `key.sealed`, `dev.sh`/`start.sh` |
| Survived re-provisionings | 2026-10-29 11:28 and 2026-11-05 16:57 (same fingerprint each time) | boot logs + `.env` mtime |

## Rules used by these documents

- **No secrets.** No API key, token, or credential appears anywhere in these files. The key is
  identified only by its sha256-12 fingerprint. Sanitized config examples use `<PROVIDER_API_KEY>`.
- **Evidence over narrative.** Each claim carries its source (file + line, commit, or test name).
- **Honesty about gaps.** Anything not demonstrably verified is marked `NOT VERIFIED` / `UNKNOWN`.
- **Original project untouched.** This documentation was produced read-only.
