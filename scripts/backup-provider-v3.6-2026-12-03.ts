/**
 * glm-provider — Production-ready OpenAI-compatible provider for GLM-5.3-Flash
 *
 * Bridges any OpenAI SDK client (Cline / Roo Code / curl / python-openai) to the
 * current Z.ai account via z-ai-web-dev-sdk. The account token is read from
 * /etc/.z-ai-config (or ~/.z-ai-config) automatically — zero key management.
 *
 * Hard-won lessons embedded (do not violate):
 *  - Backend serves the account's own model regardless of the requested one
 *    => rewrite `model` in every response/chunk + add `served_model`.
 *  - Backend rejects max_tokens > 98304 with error 1210 "max_tokens参数非法：限制数值范围[1,98304]"
 *    => clamp max_tokens into [1, 98304] (Cline sends 128000 by default).
 *  - `stream` must actually be copied from the request body into the payload
 *    (classic bug: forgetting it => "stream requested but not supported").
 *  - The platform ROTATES /etc/.z-ai-config credentials while this process
 *    idles AND can boot the sandbox with credentials upstream does not accept
 *    yet (observed 2026-10-28/29, 11-05, 11-13, 11-14 morning, 11-15 03:45:
 *    gaps of up to ~12 min before valid credentials arrive). Upstream then
 *    answers 401 "missing X-Token header". 5-layer self-healing:
 *      (1) config-mtime watcher (30s) resets the SDK client proactively the
 *          moment the platform rotates the credentials file,
 *      (2) 429 rate-limit windows are absorbed IN-REQUEST for ~13s; auth
 *          (401 rotation) failures fail FAST (~4s) with 503 + Retry-After —
 *          rotation windows run for minutes so absorbing them is pointless;
 *          measured proxy limits cut byte-silent requests at ~30s with 502
 *          (2026-11-15 04:46) or longer with 504 (03:47),
 *      (3) a background heal loop pings upstream every 10s for up to 20 min
 *          once any auth failure is seen — it bridges the rotation window
 *          server-side without holding any client request,
 *      (4) a 10-min keepalive ping validates auth during idle hours,
 *      (5) 4 consecutive failed keepalives => process.exit(1): the
 *          supervisor restarts us within 3s into a fully fresh state.
 *    getZAI() also refuses to create a client from a missing/empty config
 *    (no more cached tokenless clients). All state surfaces via GET /health.
 *  - Upstream speaks NATIVE OpenAI tool-calling (verified against the backend):
 *    forward `tools`/`tool_choice` and preserve assistant `tool_calls` +
 *    `tool` role messages untouched — never rewrite them into prose notes.
 */

import ZAI from "z-ai-web-dev-sdk";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

const PORT = 3040;
const MODEL_ID = "glm-5.3-flash";
const MAX_OUTPUT_TOKENS = 98304;

/**
 * Key resolution is cwd-independent:
 *  1. process.env.PROVIDER_API_KEY (dev boot: `cd service dir` -> bun auto-loads the service .env)
 *  2. <cwd>/.env (explicit file read, same as bun auto-load)
 *  3. <cwd>/mini-services/glm-provider/.env (production boot: compiled bundle launched from project root)
 * Fail-fast if none yields a key — the service must never run keyless.
 */
function loadApiKey(): string {
  const fromEnv = (process.env.PROVIDER_API_KEY || "").trim();
  if (fromEnv) return fromEnv;
  const candidates = [
    path.join(process.cwd(), ".env"),
    path.join(process.cwd(), "mini-services", "glm-provider", ".env"),
  ];
  for (const file of candidates) {
    try {
      for (const line of readFileSync(file, "utf-8").split("\n")) {
        const m = line.match(/^\s*PROVIDER_API_KEY\s*=\s*(\S+)\s*$/);
        if (m) return m[1].replace(/^["']|["']$/g, "");
      }
    } catch {
      /* candidate absent — try next */
    }
  }
  return "";
}

const API_KEY = loadApiKey();
if (!API_KEY) {
  console.error(
    "[fatal] PROVIDER_API_KEY missing — refusing to start (fail-fast). " +
      "Fix: run `bun .zscripts/unseal-provider-key.ts` (restores .env from the sealed blob) " +
      "or create mini-services/glm-provider/.env with PROVIDER_API_KEY=<key>."
  );
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/* ZAI client singleton (with self-healing reset)                      */
/* ------------------------------------------------------------------ */

let zaiClient: any = null;

/**
 * True when the platform credentials file currently parses and carries a
 * token — mirrors what loadConfig() needs to produce a usable client.
 */
function configLooksValid(): boolean {
  try {
    const cfg = JSON.parse(readFileSync(currentConfigPath(), "utf-8"));
    return Boolean(cfg && cfg.baseUrl && cfg.apiKey);
  } catch {
    return false;
  }
}

async function getZAI(): Promise<any> {
  if (!zaiClient) {
    // Never create a client from a mid-rotation / empty config: a tokenless
    // client makes every request fail with "missing X-Token header" until
    // something resets it. Throw instead — callUpstream's auth-retry path
    // will wait for the platform to finish writing and then re-read.
    if (!configLooksValid()) {
      throw new Error(
        `config-not-ready: ${currentConfigPath()} is missing, unparseable, or has no apiKey yet (platform rotation in progress?)`
      );
    }
    zaiClient = await ZAI.create();
  }
  return zaiClient;
}

function resetZAI(): void {
  zaiClient = null;
}

/* ------------------------------------------------------------------ */
/* Logging                                                             */
/* ------------------------------------------------------------------ */

function log(...args: unknown[]): void {
  console.log(`[${new Date().toISOString()}]`, ...args);
}

/* ------------------------------------------------------------------ */
/* CORS                                                                */
/* ------------------------------------------------------------------ */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Api-Key, X-Request-Id",
  "Access-Control-Expose-Headers": "Content-Type, X-Request-Id",
  "Access-Control-Max-Age": "86400",
};

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS, ...extraHeaders },
  });
}

function openAIError(
  status: number,
  message: string,
  code?: string,
  type?: string,
  extraHeaders: Record<string, string> = {}
): Response {
  return json(
    {
      error: {
        message,
        type: type || (status === 401 ? "invalid_request_error" : status === 429 ? "rate_limit_error" : "api_error"),
        param: null,
        code: code ?? null,
      },
    },
    status,
    extraHeaders
  );
}

/* ------------------------------------------------------------------ */
/* Message sanitization — must NEVER throw                             */
/* ------------------------------------------------------------------ */

/** Flatten any message content (string / parts array / object) into plain text. */
function extractText(content: unknown): string {
  try {
    if (content === null || content === undefined) return "";
    if (typeof content === "string") return content;
    if (typeof content === "number" || typeof content === "boolean") return String(content);
    if (Array.isArray(content)) {
      return content
        .map((p: any) => {
          if (typeof p === "string") return p;
          if (p && typeof p === "object" && typeof p.text === "string") return p.text;
          return "";
        })
        .filter(Boolean)
        .join("\n");
    }
    if (typeof content === "object") return JSON.stringify(content);
    return "";
  } catch {
    return "";
  }
}

/**
 * sanitizeMessages — pass system/user/assistant through as-is, NATIVELY
 * preserving OpenAI tool-calling structures: assistant messages keep their
 * `tool_calls` array, `tool` role messages keep `tool_call_id` (the upstream
 * backend accepts and requires the native format — verified end-to-end).
 * Legacy `function` role => user message formatted as "[name result]".
 * Empty system/user messages are skipped. NEVER throws.
 */
function sanitizeMessages(messages: unknown): Array<Record<string, any>> {
  const out: Array<Record<string, any>> = [];
  try {
    if (!Array.isArray(messages)) return out;
    for (const m of messages) {
      try {
        if (!m || typeof m !== "object") continue;
        const role = typeof (m as any).role === "string" ? (m as any).role.toLowerCase() : "";
        const content = extractText((m as any).content);

        // Assistant messages with tool_calls pass through NATIVELY so the
        // upstream model sees a valid OpenAI tool-calling transcript.
        if (role === "assistant" && Array.isArray((m as any).tool_calls) && (m as any).tool_calls.length > 0) {
          out.push({ role: "assistant", content: content ? content : null, tool_calls: (m as any).tool_calls });
          continue;
        }

        if (role === "system" || role === "user" || role === "assistant") {
          if (!content.trim()) continue; // skip empty messages
          out.push({ role, content });
          continue;
        }

        // Native tool result message (OpenAI format) — preserve tool_call_id.
        if (role === "tool") {
          if (!content.trim()) continue;
          const tm: Record<string, any> = { role: "tool", content };
          const tcid = (m as any).tool_call_id;
          if (typeof tcid === "string" && tcid) tm.tool_call_id = tcid;
          else if (typeof (m as any).name === "string" && (m as any).name) tm.name = (m as any).name;
          out.push(tm);
          continue;
        }

        // Legacy "function" role — upstream has no native support; keep the
        // graceful text conversion so old clients still work.
        if (role === "function") {
          if (!content.trim()) continue;
          const name = (m as any).name || (m as any).tool_call_id || "tool";
          out.push({ role: "user", content: `[${name} result]\n${content}` });
          continue;
        }

        // unknown roles with content -> treat as user
        if (content.trim()) out.push({ role: "user", content });
      } catch {
        /* never throw */
      }
    }
  } catch {
    /* never throw */
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Request body normalization                                          */
/* ------------------------------------------------------------------ */

function toFiniteNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function buildPayload(body: any): { payload: any; modelRequested: string } {
  // Normalize the model name: lowercase + trim, default glm-5.3-flash.
  let modelRequested = MODEL_ID;
  if (body && typeof body.model === "string" && body.model.trim()) {
    modelRequested = body.model.toLowerCase().trim();
  }

  const payload: any = {
    model: modelRequested,
    messages: sanitizeMessages(body?.messages),
    thinking: body?.thinking?.type === "enabled" ? { type: "enabled" } : { type: "disabled" },
    stream: body?.stream === true, // careful: actually read body.stream
  };

  // Native tool-calling passthrough (OpenAI-compatible; verified upstream).
  if (Array.isArray(body?.tools) && body.tools.length > 0) {
    payload.tools = body.tools;
  }
  if (body?.tool_choice !== undefined && body?.tool_choice !== null) {
    payload.tool_choice = body.tool_choice;
  }
  // Accepted by upstream (probed 2026-10-28) and emitted by OpenCode's AI SDK.
  if (typeof body?.parallel_tool_calls === "boolean") {
    payload.parallel_tool_calls = body.parallel_tool_calls;
  }
  if (body?.stream_options && typeof body.stream_options === "object") {
    payload.stream_options = body.stream_options;
  }

  // Allowed numeric params only.
  for (const key of ["temperature", "top_p", "presence_penalty", "frequency_penalty"] as const) {
    const n = toFiniteNumber(body?.[key]);
    if (n !== null) payload[key] = n;
  }

  // max_tokens: accept max_tokens OR max_completion_tokens, number or numeric string,
  // clamp into [1, 98304] — backend rejects larger values with error 1210.
  const rawMax = body?.max_tokens ?? body?.max_completion_tokens;
  if (rawMax !== undefined && rawMax !== null && rawMax !== "") {
    const n = toFiniteNumber(rawMax);
    if (n === null) {
      log(`ignored invalid max_tokens: ${JSON.stringify(rawMax)}`);
    } else {
      const rounded = Math.round(n);
      const clamped = Math.min(MAX_OUTPUT_TOKENS, Math.max(1, rounded));
      if (clamped !== rounded) log(`clamped max_tokens ${rounded} -> ${clamped}`);
      payload.max_tokens = clamped;
    }
  }

  return { payload, modelRequested };
}

/* ------------------------------------------------------------------ */
/* Upstream call with retry + self-healing                             */
/* ------------------------------------------------------------------ */

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function errorString(err: unknown): string {
  try {
    if (err instanceof Error) return `${err.name}: ${err.message}`;
    return String(err);
  } catch {
    return "unknown error";
  }
}

function isRateLimitError(err: unknown): boolean {
  const s = errorString(err);
  return /\b429\b/.test(s) || /rate\s*limit/i.test(s);
}

function isAuthError(err: unknown): boolean {
  const s = errorString(err);
  return (
    /\b40[13]\b/.test(s) ||
    /unauthorized/i.test(s) ||
    /authentication/i.test(s) ||
    /invalid[_\s-]?api[_\s-]?key/i.test(s) ||
    /expired/i.test(s) ||
    /token.*(invalid|过期|失效)/i.test(s) ||
    /x-token/i.test(s) || // upstream 401 body: {"error":"missing X-Token header"}
    /config-not-ready/i.test(s) || // getZAI() refused a tokenless config
    /认证/.test(s) ||
    /鉴权/.test(s)
  );
}

function upstreamStatus(err: unknown): number {
  const m = /\bstatus\s+(\d{3})\b/.exec(errorString(err));
  if (m) {
    const code = Number(m[1]);
    if (code >= 400 && code <= 599) return code;
  }
  if (isRateLimitError(err)) return 429;
  if (isAuthError(err)) return 401;
  return 502;
}

function upstreamMessage(err: unknown): string {
  const raw = errorString(err);
  const m = /\bstatus\s+\d{3}\s*:\s*([\s\S]+)$/.exec(raw);
  const bodyText = m ? m[1].trim() : raw;
  try {
    const parsed = JSON.parse(bodyText);
    const msg = parsed?.error?.message || parsed?.message || parsed?.msg;
    if (typeof msg === "string" && msg) return msg;
  } catch {
    /* not JSON — use raw */
  }
  return bodyText.slice(0, 500);
}

function upstreamCode(err: unknown): string | null {
  const m = /\bstatus\s+\d{3}\s*:\s*([\s\S]+)$/.exec(errorString(err));
  if (!m) return null;
  try {
    const parsed = JSON.parse(m[1].trim());
    const code = parsed?.error?.code ?? parsed?.code;
    if (code !== undefined && code !== null) return String(code);
  } catch {
    /* ignore */
  }
  return null;
}

/** Upstream code 1261: prompt + max_tokens TOGETHER exceed the context window. */
function isContextOverflowError(err: unknown): boolean {
  const s = errorString(err);
  return /\b1261\b/.test(s) || /prompt exceeds max length/i.test(s);
}

type UpstreamOk = { ok: true; result: unknown };
type UpstreamFail = { ok: false; status: number; message: string; code: string | null; rateLimited: boolean };

/**
 * In-request retry ladders — per failure class, each with its own budget.
 * Measured facts: (a) proxy limits cut byte-silent requests at ~30s with 502
 * (2026-11-15 04:46) / longer holds with 504 (03:47), so nothing in-request
 * may wait past ~25s; (b) credential-rotation windows run ~2-4 min
 * (2026-11-15/19/21, 12-01/02) with validity landing 1-61s AFTER the config
 * write (2026-11-21 07:49, 2026-12-01 15:27, 2026-12-02 18:12:17->18:12:25).
 * During ANY in-progress window (fresh config OR heal loop armed) auth
 * failures HOLD ~22s — parking stretches each client attempt across ~24s of
 * wall time, so the client's OWN retry budget spans the whole window
 * (measured 2026-12-02: OpenCode gave up 50s before healing with 4s
 * fail-fast attempts); outside windows auth fails fast; (c) 429 rate-limit
 * windows are shorter (seconds to ~a minute) — worth a brief absorb.
 */
const AUTH_RETRY_DELAYS_MS = [1_000, 3_000];
const AUTH_BUDGET_MS = 5_000;
/** Hold threshold: credentials file younger than this counts as "rotation in
 * progress" — a just-written config becomes valid within 1-61s observed. */
const FRESH_CONFIG_MS = 90_000;
const HOLD_AUTH_RETRY_DELAYS_MS = [2_000, 2_000, 3_000, 3_000, 4_000, 4_000];
const HOLD_AUTH_BUDGET_MS = 22_000;
const RATE_RETRY_DELAYS_MS = [1_000, 3_000, 8_000];
const RATE_BUDGET_MS = 13_000;
const AUTH_RETRY_WINDOW_S = Math.round(AUTH_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0) / 1000);
const RATE_RETRY_WINDOW_S = Math.round(RATE_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0) / 1000);
/** Output-ceiling shrink ladder for upstream 1261 context overflow (instant retries). */
const CTX_OVERFLOW_TOKENS_LADDER = [49152, 16384, 4096];

/** Requests currently inside callUpstream — escalation never kills live traffic. */
let upstreamInFlight = 0;

/**
 * Layer 3 — background credential heal. Armed the first time any auth failure
 * is observed (in a request or a keepalive ping). Pings upstream every 10s
 * (max_tokens=1) for up to 20 min; each ping re-reads the config, so the
 * moment the platform writes valid credentials we flip healthy — without any
 * client request being held. A 429 proves auth passed (quota is enforced
 * after auth) and counts as healed. Disarmed on success or budget exhaustion.
 */
let healLoopActive = false;
const HEAL_LOOP_INTERVAL_MS = 10_000;
const HEAL_LOOP_BUDGET_MS = 20 * 60_000;

function startHealLoop(reason: string): void {
  if (healLoopActive) return;
  healLoopActive = true;
  const deadline = Date.now() + HEAL_LOOP_BUDGET_MS;
  log(`[heal] background heal loop armed (${reason}) — pinging every ${HEAL_LOOP_INTERVAL_MS / 1000}s until upstream accepts us (budget ${HEAL_LOOP_BUDGET_MS / 60000}min)`);
  void (async () => {
    try {
      while (Date.now() < deadline) {
        await sleep(HEAL_LOOP_INTERVAL_MS);
        try {
          resetZAI();
          const zai = await getZAI();
          await zai.chat.completions.create({
            model: MODEL_ID,
            messages: [{ role: "user", content: "ping" }],
            max_tokens: 1,
            stream: false,
            thinking: { type: "disabled" },
          });
          markUpstreamOk("heal loop ping");
          log("[heal] upstream healthy again — heal loop disarmed");
          return;
        } catch (err) {
          const now = new Date().toISOString();
          UPSTREAM_STATE.last_check_at = now;
          UPSTREAM_STATE.last_error = errorString(err).slice(0, 300);
          UPSTREAM_STATE.last_error_at = now;
          if (isRateLimitError(err)) {
            markUpstreamOk("heal loop ping (429 = auth OK)");
            log("[heal] upstream reachable again (429 rate-limited) — heal loop disarmed");
            return;
          }
          log(`[heal] still failing: ${errorString(err).slice(0, 140)}`);
        }
      }
      log("[heal] heal loop budget exhausted — leaving it to the keepalive watchdog");
    } finally {
      healLoopActive = false;
    }
  })();
}

async function callUpstream(payload: any, tag: string): Promise<UpstreamOk | UpstreamFail> {
  upstreamInFlight += 1;
  const startedAt = Date.now();
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        const zai = await getZAI();
        const result = await zai.chat.completions.create(payload);
        return { ok: true, result };
      } catch (err) {
        const s = errorString(err).slice(0, 600);
        log(`[${tag}] upstream attempt ${attempt} failed: ${s}`);
        const rateLimited = isRateLimitError(err);
        const authFailed = isAuthError(err);
        const contextOverflow = isContextOverflowError(err);
        // Class-specific ladder. Auth failures get a LONG hold while a
        // rotation window is in progress — either the config is FRESH (a
        // just-written config becomes valid within 1-61s observed) or the
        // heal loop is already armed (window open). Holding stretches each
        // client attempt across ~24s of wall time, so the client's own retry
        // budget spans the whole window. With no window in progress (stale
        // config, heal disarmed), fail fast.
        const freshConfig = configAgeMs() < FRESH_CONFIG_MS;
        const holdWindow = authFailed && (freshConfig || healLoopActive);
        const delays = rateLimited
          ? RATE_RETRY_DELAYS_MS
          : holdWindow
            ? HOLD_AUTH_RETRY_DELAYS_MS
            : AUTH_RETRY_DELAYS_MS;
        const budget = rateLimited
          ? RATE_BUDGET_MS
          : holdWindow
            ? HOLD_AUTH_BUDGET_MS
            : AUTH_BUDGET_MS;
        const step = Math.min(attempt - 1, delays.length - 1);
        const delay = delays[step];

        // Retryable failures: 429 windows get a brief in-request absorb
        // (short windows pass invisibly); auth windows do NOT — they run for
        // minutes, so fail fast + honest 503 and let the heal loop bridge.
        const elapsed = Date.now() - startedAt;
        if ((rateLimited || authFailed) && elapsed + delay < budget) {
          if (authFailed) {
            resetZAI();
            startHealLoop("auth failure during request");
          }
          log(`[${tag}] ${rateLimited ? "429 rate limit" : "auth failure"}${holdWindow ? ` (window active, config ${Math.round(configAgeMs() / 1000)}s old — holding)` : ""} -> retry ${attempt} after ${delay / 1000}s (budget ${Math.max(0, Math.round((budget - elapsed) / 1000))}s left)`);
          await sleep(delay);
          continue;
        }

        // Context overflow (upstream code 1261 "Prompt exceeds max length"):
        // the upstream budget counts prompt + max_tokens TOGETHER, so clients
        // asking for the full 98304 output ceiling with a fat session get 1261
        // even though the prompt alone would fit. Retry instantly with a
        // smaller output ceiling — real replies rarely need anywhere near 98k
        // tokens, so this rescues the request with no visible difference.
        if (contextOverflow) {
          const currentMax = typeof payload.max_tokens === "number" ? payload.max_tokens : 98304;
          const nextCeiling = CTX_OVERFLOW_TOKENS_LADDER.find((v) => v < currentMax);
          if (nextCeiling !== undefined) {
            payload = { ...payload, max_tokens: nextCeiling };
            log(`[${tag}] context overflow (1261) -> retrying with max_tokens=${nextCeiling}`);
            continue;
          }
        }

        return {
          ok: false,
          status: upstreamStatus(err),
          message: upstreamMessage(err),
          code: upstreamCode(err),
          rateLimited,
        };
      }
    }
  } finally {
    upstreamInFlight -= 1;
  }
}

/* ------------------------------------------------------------------ */
/* Self-healing watchdog: config-rotation watcher + keepalive ping     */
/* ------------------------------------------------------------------ */

const CONFIG_WATCH_INTERVAL_MS = 30_000;
const WATCHDOG_FIRST_DELAY_MS = 15_000;
const WATCHDOG_INTERVAL_MS = 10 * 60_000;

const UPSTREAM_STATE = {
  last_check_at: null as string | null,
  last_ok_at: null as string | null,
  last_error: null as string | null,
  last_error_at: null as string | null,
  consecutive_failures: 0,
  config_path_seen: "",
  config_mtime_seen: null as string | null,
};

/** Same resolution order as the SDK's loadConfig() so we stat the SAME file. */
function currentConfigPath(): string {
  const home = process.env.HOME || "/root";
  const candidates = [
    path.join(process.cwd(), ".z-ai-config"),
    path.join(home, ".z-ai-config"),
    "/etc/.z-ai-config",
  ];
  for (const p of candidates) {
    try {
      if (statSync(p).isFile()) return p;
    } catch {
      /* candidate absent — try next */
    }
  }
  return "/etc/.z-ai-config";
}

function readConfigMtimeMs(): number | null {
  try {
    return statSync(currentConfigPath()).mtimeMs;
  } catch {
    return null;
  }
}

/** Seconds since the platform last touched the credentials file (Infinity if unreadable). */
function configAgeMs(): number {
  const m = readConfigMtimeMs();
  return m === null ? Number.POSITIVE_INFINITY : Date.now() - m;
}

function refreshConfigFingerprint(): void {
  try {
    const p = currentConfigPath();
    const st = statSync(p);
    UPSTREAM_STATE.config_path_seen = p;
    UPSTREAM_STATE.config_mtime_seen = new Date(st.mtimeMs).toISOString();
  } catch {
    /* file momentarily missing — keep the previous fingerprint */
  }
}

function markUpstreamOk(what: string): void {
  const now = new Date().toISOString();
  const announce = UPSTREAM_STATE.last_ok_at === null || UPSTREAM_STATE.consecutive_failures > 0;
  UPSTREAM_STATE.last_check_at = now;
  UPSTREAM_STATE.last_ok_at = now;
  UPSTREAM_STATE.last_error = null;
  UPSTREAM_STATE.consecutive_failures = 0;
  if (announce) log(`[watchdog] upstream healthy (${what})`);
}

function markUpstreamFail(err: unknown, what: string): void {
  const now = new Date().toISOString();
  UPSTREAM_STATE.last_check_at = now;
  UPSTREAM_STATE.last_error = errorString(err).slice(0, 300);
  UPSTREAM_STATE.last_error_at = now;
  UPSTREAM_STATE.consecutive_failures += 1;
  log(`[watchdog] ${what} failed (streak ${UPSTREAM_STATE.consecutive_failures}): ${UPSTREAM_STATE.last_error}`);
  // Arm the background heal loop as well — it re-reads the config every 20s,
  // which both bridges rotation windows and recovers far faster than waiting
  // for the next 10-min keepalive tick.
  startHealLoop("keepalive ping failure");
  // Layer 4 — last-resort escalation: if the upstream stays hard-broken for
  // ~4 keepalive cycles, exit so the supervisor restarts us within 3s into a
  // fully fresh state (fresh config read, fresh client, fresh timers).
  // Never while a client request is in flight.
  if (UPSTREAM_STATE.consecutive_failures >= 4 && upstreamInFlight === 0) {
    log("[watchdog] 4 consecutive keepalive failures -> escalating: process.exit(1), supervisor restarts us fresh");
    process.exit(1);
  }
}

/**
 * Layer 1 — proactive rotation detection. The SDK singleton keeps serving the
 * token it read at create() time from memory; when the platform rotates the
 * credentials file mid-idle, every request dies with 401 "missing X-Token
 * header" until something re-reads the file. Watching the mtime and dropping
 * the cached client the moment the file changes heals BEFORE anything fails.
 * Only reset once the new file parses and carries baseUrl+apiKey, so a
 * mid-rewrite window never leaves us with a broken client (the changed-but-
 * invalid file is re-checked on the next tick instead).
 */
let lastConfigMtimeMs: number | null = null;

function armConfigWatcher(): void {
  lastConfigMtimeMs = readConfigMtimeMs();
  refreshConfigFingerprint();
  setInterval(() => {
    try {
      const m = readConfigMtimeMs();
      if (m === null) return;
      if (lastConfigMtimeMs === null) {
        lastConfigMtimeMs = m; // file appeared after boot
        return;
      }
      if (m === lastConfigMtimeMs) return;
      if (!configLooksValid()) {
        log("[watchdog] config changed but not yet valid — waiting for the platform to finish writing it");
        return;
      }
      log(`[watchdog] ${currentConfigPath()} rotated -> resetting SDK client (proactive, before any request fails)`);
      resetZAI();
      refreshConfigFingerprint();
      lastConfigMtimeMs = m;
    } catch (e) {
      log(`[watchdog] config watcher error: ${errorString(e)}`);
    }
  }, CONFIG_WATCH_INTERVAL_MS);
  log(`[watchdog] config-rotation watcher armed (every ${CONFIG_WATCH_INTERVAL_MS / 1000}s, file: ${currentConfigPath()})`);
}

/**
 * Layer 3 — keepalive. A minimal upstream chat request (max_tokens=1) every
 * 10 minutes proves auth + connectivity while the service idles. Auth
 * failures flow through callUpstream's resetZAI()+backoff path, so after
 * hours away the credentials are already healed before the first real client
 * request arrives. A 429 still proves auth passed (quota is enforced after
 * auth) -> recorded as reachable, not as a failure streak.
 */
async function watchdogPing(): Promise<void> {
  const probe = await callUpstream(
    {
      model: MODEL_ID,
      messages: [{ role: "user", content: "ping" }],
      max_tokens: 1,
      stream: false,
      thinking: { type: "disabled" },
    },
    "watchdog"
  );
  if (probe.ok) {
    markUpstreamOk("keepalive ping");
  } else if (probe.status === 429) {
    const now = new Date().toISOString();
    UPSTREAM_STATE.last_check_at = now;
    UPSTREAM_STATE.last_ok_at = now;
    UPSTREAM_STATE.last_error = `rate limited (429) at ${now}`;
    UPSTREAM_STATE.last_error_at = now;
    UPSTREAM_STATE.consecutive_failures = 0;
    log("[watchdog] keepalive ping rate-limited (429) — auth OK, connectivity OK");
  } else {
    markUpstreamFail(new Error(`${probe.status}: ${probe.message}`), "keepalive ping");
  }
}

function armWatchdog(): void {
  armConfigWatcher();
  setTimeout(() => {
    void watchdogPing().catch((e) => markUpstreamFail(e, "keepalive ping"));
    setInterval(() => {
      void watchdogPing().catch((e) => markUpstreamFail(e, "keepalive ping"));
    }, WATCHDOG_INTERVAL_MS);
  }, WATCHDOG_FIRST_DELAY_MS);
  log(`[watchdog] keepalive armed (first ping in ${WATCHDOG_FIRST_DELAY_MS / 1000}s, then every ${WATCHDOG_INTERVAL_MS / 60000}min)`);
}

/* ------------------------------------------------------------------ */
/* Response shaping (model rewriting)                                  */
/* ------------------------------------------------------------------ */

function buildNonStreamResponse(result: unknown, modelRequested: string, created: number): any {
  let resp: any = result;
  if (!resp || typeof resp !== "object" || !Array.isArray(resp.choices)) {
    let text = "";
    try {
      if (typeof result === "string") text = result;
      else if (result && typeof result === "object") {
        const r: any = result;
        text = r.content ?? r.output_text ?? extractText(r.choices?.[0]?.message?.content) ?? "";
        if (!text && typeof r === "object") text = "";
      }
    } catch {
      text = "";
    }
    resp = {
      id: `chatcmpl-${crypto.randomUUID()}`,
      object: "chat.completion",
      created,
      model: modelRequested,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: String(text ?? "") },
          finish_reason: "stop",
        },
      ],
      usage: (result as any)?.usage,
    };
  }
  const served = typeof resp.model === "string" && resp.model ? resp.model : "unknown";
  resp.model = modelRequested;
  resp.served_model = served;
  return resp;
}

/** Wrap a plain JSON result into a one-shot SSE sequence (client asked for stream). */
function jsonToSse(resp: any): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(resp)}\n\n`));
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
}

/**
 * Pass the upstream SSE stream through while rewriting `model` in every
 * `data:` line via safe JSON.parse (fall back to the original line on parse
 * failure), preserving the `data: [DONE]` terminator.
 */
function sseRewriteStream(
  upstream: ReadableStream<Uint8Array>,
  modelRequested: string,
  tag: string
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let lastServed = "unknown";

  const rewriteLine = (line: string): string => {
    try {
      const trimmed = line.replace(/\r$/, "");
      if (!trimmed.startsWith("data:")) return line;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") return line;
      let parsed: any;
      try {
        parsed = JSON.parse(data);
      } catch {
        return line; // fall back to the original line on parse failure
      }
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.model === "string" && parsed.model) {
          lastServed = parsed.model;
        }
        parsed.served_model = lastServed;
        parsed.model = modelRequested;
        return `data: ${JSON.stringify(parsed)}`;
      }
      return line;
    } catch {
      return line;
    }
  };

  return upstream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        try {
          buffer += decoder.decode(chunk, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) controller.enqueue(encoder.encode(rewriteLine(line) + "\n"));
        } catch (e) {
          log(`[${tag}] transform error: ${errorString(e)}`);
          controller.enqueue(chunk); // never break the stream
        }
      },
      flush(controller) {
        try {
          if (buffer) controller.enqueue(encoder.encode(rewriteLine(buffer) + "\n"));
        } catch {
          /* ignore */
        }
      },
    })
  );
}

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */

function extractClientKey(req: Request): string {
  const auth = req.headers.get("authorization");
  if (auth) {
    const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (m) return m[1].trim();
  }
  const xk = req.headers.get("x-api-key");
  if (xk) return xk.trim();
  return "";
}

function keysMatch(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    const enc = new TextEncoder();
    const ab = enc.encode(a);
    const bb = enc.encode(b);
    return crypto.timingSafeEqual(ab, bb);
  } catch {
    return a === b;
  }
}

function unauthorized(): Response {
  return openAIError(
    401,
    'Invalid or missing API key. Send it as "Authorization: Bearer <key>" header (or "X-Api-Key: <key>"). ' +
      "The key is shown in the provider UI at the site root and stored in mini-services/glm-provider/.env as PROVIDER_API_KEY.",
    "invalid_api_key"
  );
}

/* ------------------------------------------------------------------ */
/* Route handlers                                                      */
/* ------------------------------------------------------------------ */

const CREATED = Math.floor(Date.now() / 1000);

function serviceInfo() {
  return {
    service: "glm-provider",
    model: MODEL_ID,
    endpoints: {
      health: "GET /health",
      models: "GET /v1/models",
      chat_completions: "POST /v1/chat/completions",
    },
    features: [
      "openai-compatible chat completions",
      "real SSE streaming",
      "thinking mode (enabled/disabled)",
      "max_tokens auto-clamp to 98304",
      "model rewriting with served_model transparency",
      "429 retry + auth self-healing",
    ],
    limits: { max_output_tokens: MAX_OUTPUT_TOKENS },
    auth: {
      type: "api_key",
      required_for: ["POST /v1/chat/completions"],
      headers: ["Authorization: Bearer <key>", "X-Api-Key: <key>"],
    },
  };
}

async function handleChatCompletions(req: Request): Promise<Response> {
  const key = extractClientKey(req);
  if (!key || !keysMatch(key, API_KEY)) {
    log("[chat] 401 unauthorized request (missing or invalid key)");
    return unauthorized();
  }

  // Parse body — defensive: malformed JSON => OpenAI-style 400.
  let body: any;
  try {
    body = await req.json();
  } catch {
    return openAIError(400, "Request body is not valid JSON.", null, "invalid_request_error");
  }
  if (!body || typeof body !== "object") {
    return openAIError(400, "Request body must be a JSON object.", null, "invalid_request_error");
  }

  const { payload, modelRequested } = buildPayload(body);
  const stream = payload.stream === true;
  const tag = `chat ${crypto.randomUUID().slice(0, 8)}`;
  const nMsgs = Array.isArray(payload.messages) ? payload.messages.length : 0;
  log(`[${tag}] model=${modelRequested} stream=${stream} messages=${nMsgs} max_tokens=${payload.max_tokens ?? "(default)"} thinking=${payload.thinking?.type}`);

  if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
    return openAIError(400, "messages must be a non-empty array.", null, "invalid_request_error");
  }

  const upstream = await callUpstream(payload, tag);
  if (!upstream.ok) {
    log(`[${tag}] failed after retries: status=${upstream.status} code=${upstream.code} msg=${upstream.message.slice(0, 200)}`);
    // Auth still pending after the in-request ladder: the platform is
    // mid-rotation. Answer 503 + Retry-After (never a hung request — the
    // proxy 504s those anyway). The background heal loop flips us healthy
    // within ~10s of the credentials landing, and the 22s hold rescues most
    // arrivals during the window directly.
    if (upstream.status === 401) {
      return openAIError(
        503,
        "Upstream credentials are being rotated by the platform. The provider holds requests ~22s and keeps healing in the background (re-check every 10s); rotation windows observed so far pass within ~2-4 minutes — resend shortly.",
        "upstream_auth_pending",
        undefined,
        { "Retry-After": "10" }
      );
    }
    // Rate limit survived the ladder: give the client a guided wait instead
    // of a bare 429 (OpenCode's own exponential backoff on a bare 429 is what
    // made the agent feel very slow on 2026-11-15 04:03-04:07).
    if (upstream.rateLimited) {
      return openAIError(
        429,
        "Upstream rate limit reached. The provider already absorbed ~12s of retries; wait ~30s and retry.",
        "upstream_rate_limited",
        "rate_limit_error",
        { "Retry-After": "30" }
      );
    }
    // Context overflow survived the shrink ladder: the conversation itself is
    // bigger than the model's context window. Be actionable — clients show
    // this message verbatim.
    if (upstream.code === "1261") {
      return openAIError(
        400,
        "Conversation exceeds the model context window even with the smallest max_tokens the provider tried. Start a new session (or compact/clear context) in your client and resend.",
        "context_length_exceeded"
      );
    }
    return openAIError(upstream.status, upstream.message, upstream.code ?? undefined);
  }

  const created = Math.floor(Date.now() / 1000);

  // Stream path: SDK returns the raw SSE ReadableStream for stream requests.
  if (stream) {
    let body_stream: ReadableStream<Uint8Array> | null = null;
    if (upstream.result instanceof ReadableStream) {
      body_stream = sseRewriteStream(upstream.result as ReadableStream<Uint8Array>, modelRequested, tag);
    } else if (upstream.result && typeof upstream.result === "object") {
      // Backend answered JSON even though stream was requested — wrap as one-shot SSE.
      log(`[${tag}] upstream returned JSON for a stream request -> wrapping into SSE`);
      body_stream = jsonToSse(buildNonStreamResponse(upstream.result, modelRequested, created));
    }
    if (body_stream) {
      log(`[${tag}] streaming response started`);
      return new Response(body_stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
          ...CORS_HEADERS,
        },
      });
    }
    // Unexpected upstream shape — degrade to non-stream JSON.
    log(`[${tag}] unexpected upstream result shape (${typeof upstream.result}) -> returning JSON`);
  }

  // Non-stream path.
  const resp = buildNonStreamResponse(upstream.result, modelRequested, created);
  const usage = resp?.usage;
  if (usage) {
    log(`[${tag}] completed usage: prompt=${usage.prompt_tokens ?? "?"} completion=${usage.completion_tokens ?? "?"} total=${usage.total_tokens ?? "?"}`);
  } else {
    log(`[${tag}] completed (no usage reported)`);
  }
  return json(resp, 200);
}

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */

Bun.serve({
  port: PORT,
  hostname: "0.0.0.0",
  async fetch(req): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = req.method.toUpperCase();

    // CORS preflight — all routes.
    if (method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });

    try {
      if (method === "GET" && path === "/") return json(serviceInfo());
      if (method === "GET" && path === "/health")
        return json({
          status: "ok",
          service: "glm-provider",
          model: MODEL_ID,
          upstream: { ...UPSTREAM_STATE },
          self_healing: {
            config_watch_interval_s: CONFIG_WATCH_INTERVAL_MS / 1000,
            keepalive_interval_min: WATCHDOG_INTERVAL_MS / 60000,
            auth_retries: AUTH_RETRY_DELAYS_MS.length,
            auth_retry_window_s: AUTH_RETRY_WINDOW_S,
            rate_retry_window_s: RATE_RETRY_WINDOW_S,
            heal_loop_interval_s: HEAL_LOOP_INTERVAL_MS / 1000,
            heal_loop_active: healLoopActive,
          },
        });

      // Open (no auth) so the UI status badge and client model lists work.
      if (method === "GET" && path === "/v1/models") {
        return json({
          object: "list",
          data: [
            {
              id: MODEL_ID,
              object: "model",
              created: CREATED,
              owned_by: "zai",
            },
          ],
        });
      }

      if (method === "POST" && path === "/v1/chat/completions") return await handleChatCompletions(req);

      return openAIError(404, `Unknown route: ${method} ${path}. See GET / for available endpoints.`, "not_found");
    } catch (err) {
      log("[server] unhandled error:", errorString(err));
      return openAIError(500, "Internal provider error.", null);
    }
  },
});

log(`glm-provider listening on http://localhost:${PORT} (model: ${MODEL_ID}, max_output_tokens: ${MAX_OUTPUT_TOKENS})`);
armWatchdog();
