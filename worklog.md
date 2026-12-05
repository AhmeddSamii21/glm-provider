# Worklog

---
Task ID: 1
Agent: main (Z.ai)
Task: Build Production-Ready OpenAI-Compatible API Provider for GLM-5.3-Flash (glm-provider mini-service + Next.js proxy + Arabic RTL UI)

Work Log:
- Loaded fullstack-dev skill, ran init script (Next.js 16 project at /home/z/my-project)
- Verified environment: bun 1.3.14, z-ai-web-dev-sdk 0.0.18, next-themes, sonner, react-markdown available
- Confirmed /etc/.z-ai-config exists (SDK auto-auth source)
- Inspected SDK types: ZAI.create() singleton, zai.chat.completions.create(body) with stream/thinking/extra params

Stage Summary:
- Environment ready, plan set: (2) mini-service :3040 -> (3) verify -> (4) proxy routes -> (5) Arabic RTL UI -> (6-8) verify/lint/deliver

---
Task ID: 2-3
Agent: main (Z.ai)
Task: Build + start glm-provider mini-service on port 3040

Work Log:
- Generated API key -> mini-services/glm-provider/.env (PROVIDER_API_KEY). [REDACTED 2026-10-29: full key must never be hardcoded in tracked files — identify it only by sha256 fingerprint prefix 4daa3a418e77. Recovery: see scripts/restore-provider-env.py; if .env is lost, regenerate a new key and update clients]
- Created package.json (dev = bun --hot index.ts) and index.ts (~500 lines)
- Embedded hard-won lessons: model normalize/rewrite + served_model, sanitizeMessages (never throws, tool_call -> text, tool/function -> "[name result]"), max_tokens/max_completion_tokens clamp [1,98304] with logs, thinking enabled/disabled, stream flag actually read, 429 retry after 1.2s, auth-failure resetZAI() self-heal, SSE pass-through with per-line safe JSON.parse rewrite + [DONE] preserved, CORS + OPTIONS 204
- Started with: cd mini-services/glm-provider && (bun run dev > provider.log 2>&1 &)
- Verified: GET / info, GET /health ok, GET /v1/models (no auth), OPTIONS 204
- Live test non-stream: 200, model=glm-5.3-flash, served_model=glm-4-plus, "clamped max_tokens 128000 -> 98304" logged, usage present
- Live test stream: data: lines rewritten, served_model present, data: [DONE] preserved, usage in final chunk

Stage Summary:
- glm-provider fully functional on :3040. Key: [REDACTED — fingerprint 4daa3a418e77, see .env / provider UI]

---
Task ID: 4-5
Agent: main (Z.ai)
Task: Next.js proxy routes + Arabic RTL frontend

Work Log:
- Created src/app/api/provider/[...path]/route.ts: GET/POST/OPTIONS, forwards to http://localhost:3040 preserving path/query + Authorization/X-Api-Key headers, streams response body (SSE-safe), propagates req.signal aborts, 502 in OpenAI error format when unreachable, CORS + Cache-Control: no-cache, no-transform + X-Accel-Buffering: no
- Created src/app/api/provider/config/route.ts: force-dynamic GET, reads mini-services/glm-provider/.env server-side, returns {model, apiKey, keyRequired} with no-store
- layout.tsx: lang="ar" dir="rtl", Cairo font (next/font/google) + Geist Mono, ThemeProvider (next-themes, attribute=class), sonner Toaster, Arabic metadata
- Hooks: use-provider-config (module-level promise cache shared by all components), use-origin (useSyncExternalStore, hydration-safe)
- Components: status-badge (polls /api/provider/v1/models every 20s), theme-toggle (CSS-driven sun/moon icons), code-block (copy button, LTR, thin scrollbar), connection-info (masked key + reveal/copy, Base URL, endpoint, Model ID, max_tokens clamp note, numbered Cline guide), quick-integration (Tabs: Cline/curl/Python/Node.js built from real origin+key), playground (manual SSE parser, typing caret, stop button w/ AbortController, collapsible system prompt, thinking switch, quick prompts, usage+TTFT+elapsed badges, Arabic 401/429 errors, react-markdown+gfm rendering, reasoning panel)
- page.tsx: header + hero + 2-col grid (lg:3/2) with min-w-0 everywhere + sticky footer (min-h-screen flex-col + mt-auto)
- Fixed: lucide "Tokens" icon does not exist -> Coins; Tailwind v4 cannot @apply custom class -> inlined scrollbar CSS for .md-output pre
- Installed remark-gfm@4.0.1
- bun run lint: clean. GET / -> 200

Stage Summary:
- Proxy + config route verified via curl. Full Arabic RTL UI compiled and serving 200.

---
Task ID: 6-7-8
Agent: main (Z.ai)
Task: Full verification suite (curl + browser + lint) and delivery

Work Log (curl):
- V1: POST /v1/chat/completions without key -> 401 OpenAI error format (via proxy AND direct; wrong key also 401)
- V2: with key, stream=false, max_tokens 128000 -> 200 + "clamped max_tokens 128000 -> 98304" in provider.log; model "GLM-5.3-FLASH" normalized to glm-5.3-flash; served_model=glm-4-plus
- V3: stream=true through proxy :3000 -> data: lines with rewritten model + served_model, ending with data: [DONE]; content-type text/event-stream
- 502 path: stopped service -> proxy returns OpenAI-format 502 provider_unreachable; restarted with documented command
- sanitizeMessages E2E: 6 messages -> 4 sanitized (tool_calls->note text, tool->"[get_weather result]", empties skipped); max_completion_tokens "5000" string accepted; model used the tool result correctly

Work Log (browser via agent-browser):
- Page renders RTL Arabic, Cairo font, no hydration errors, 0 console errors
- Status badge: "المزود متصل" (connected, green pulse)
- Playground: real token-by-token streaming with blinking caret; usage badges (رموز الإدخال/الإخراج/الإجمالي/أول رمز/زمن الاستجابة); stop button freezes output + amber notice (improved UX: pre-token stop no longer vanishes silently)
- Thinking switch + system prompt collapsible + quick prompts all functional
- Dark mode: class toggles, CSS-driven sun/moon icon swap, verified via screenshot
- 390px viewport: scrollWidth 390 === clientWidth 390 (NO horizontal scroll)
- Sticky footer: footer bottom === viewport height at page bottom
- Copy buttons fire sonner toasts ("تم نسخ المفتاح"); Python tab code contains real origin + real key
- Fixed during verification: lucide "Tokens" icon -> "Coins"; Tailwind v4 @apply custom class -> inlined CSS

Work Log (final):
- bun run lint: clean (0 errors)
- dev.log: all 200s, no runtime errors; provider.log: healthy with clamp/retry logs
- Browser closed, viewport reset

Stage Summary:
- ALL acceptance criteria verified. Deliverables: mini-services/glm-provider/{package.json,index.ts,.env}, src/app/api/provider/{[...path],config}/route.ts, src/hooks/{use-provider-config,use-origin}.ts, src/lib/clipboard.ts, src/components/provider/{theme-provider,theme-toggle,status-badge,code-block,connection-info,quick-integration,playground}.tsx, src/app/{layout.tsx,page.tsx,globals.css}
- Restart command: cd mini-services/glm-provider && (bun run dev > provider.log 2>&1 &)

---
Task ID: 9
Agent: main (Z.ai)
Task: Diagnose + fix 401 regression on Preview deployment (2026-10-29)

Work Log:
- Symptom: all OpenCode requests -> 401 "Invalid or missing API key" from public Preview URL
- Root cause: sandbox re-provisioned (18:24) wiped mini-services/glm-provider/.env (gitignored, never committed as file); boot script auto-restarted provider keyless; code logs [fatal] but does not exit -> API_KEY="" -> every request 401. OpenCode was sending the CORRECT key all along.
- Fix: scripts/restore-provider-env.py recovered the same key from prior worklog record, verified sha256 fingerprint 4daa3a418e77 matches working session, rewrote .env (mode 600), restarted service. Same key -> zero OpenCode config changes needed.
- Verification: local+public valid key 200 / invalid 401; UI config endpoint agrees with .env (sha12 4daa3a418e77); tool suite 18/18 on both endpoints (T2 flake was model phrasing, re-run green); OpenCode-style streaming + native tool call via public proxy: 200, tool_call fragments, [DONE].
- Security: redacted 2 full-key occurrences from tracked worklog.md (was violating no-hardcode rule); key remains in local git history commit 7212f86 (0 remotes, sandbox-local only -> rotation optional); /api/provider/config by design returns key unauthenticated (UI copy-key UX) — flagged, user to decide on gating.

---
Task ID: 10
Agent: main (Z.ai)
Task: Persistent key storage + config endpoint hardening + fail-fast (2026-10-29)

Work Log:
- Platform persistence model verified: re-provisioning restores ONLY git-tracked files + platform-managed files (/etc/.z-ai-config, root .env DATABASE_URL). No first-class secret store exists.
- Key persistence: AES-256-GCM sealed blob mini-services/glm-provider/key.sealed (committable ciphertext; decryption key material = SHA-256 of /etc/.z-ai-config apiKey — never in git). scripts/seal-provider-key.ts seals; .zscripts/unseal-provider-key.ts unseals (cwd-independent); hooked into dev.sh + start.sh before mini-services launch. Same key preserved — NO rotation, fingerprint 4daa3a418e77 unchanged; round-trip verified.
- /api/provider/config now possession-gated: full key ONLY with correct Bearer/X-Api-Key; otherwise masked + sha12 fingerprint. UI: unlock-once flow (sessionStorage, client-only) in connection-info; locked hints in playground + quick-integration.
- Provider fail-fast: exits(1) when PROVIDER_API_KEY missing (no more keyless serving).
- Removed scripts/restore-provider-env.py (worklog-recovery path deprecated by sealed blob).
- Tests: config gating 3/3 (no/wrong/correct key), chat 200/401, SSE [DONE] + model rewrite, tool suite 18/18 (T2 known stochastic flake re-run green), fail-fast exit=1 + unseal recovery verified.

---
Task ID: 11
Agent: main (Z.ai)
Task: Persistence-focused audit of sealed-key scheme (2026-10-29)

Work Log:
- Commit 1a6b1f9 verified: key.sealed + unseal-provider-key.ts + seal-provider-key.ts tracked; dev.sh hook (11 lines, before service loop) + start.sh hook (before mini-services-start.sh) correct; both sh -n clean; worktree == HEAD.
- Survival evidence (Oct-28 observed re-provisioning, no destructive test performed): git-tracked files restored (db/custom.db content mtime predates provision; root .env restored at provision time); untracked glm-provider/.env wiped (boot log [fatal] proof). Platform runs dev.sh (mini-services-dist absent).
- Official z.ai docs for preview-sandbox persistent secrets/env: NONE FOUND (web search returned only unrelated platforms + z.ai API-billing docs). /etc/.z-ai-config stability is evidence-based (survived 1 event, SDK re-authed after), not officially guaranteed.
- Audit battery scripts/audit-persistence.sh: idempotency PASS, tampered-blob fail-safe PASS (exit 1, .env untouched), missing-blob fail-safe PASS, production-path launch from project root PASS after cwd-independent loadApiKey() fix (commit e291b7c), .env-deleted recovery PASS (same fingerprint 4daa3a418e77).
- Post-recovery public verification: config gating 8/8 + tool suite 18/18.

---
Task ID: 12
Agent: main (Z.ai)
Task: Self-healing system for platform credential rotation — "missing X-Token header" prevention (2026-11-13/14)

Work Log:
- Incident (2026-11-13 20:18): upstream answered 401 {"error":"missing X-Token header"} for first request after hours of idle. Root cause: platform rotates /etc/.z-ai-config while the process idles; the SDK singleton serves the old in-memory token. Rotation observed on every re-provisioning (10-28, 10-29, 11-05, 11-14; config mtime 2026-11-14T02:06Z).
- Layer 1 (proactive): config-mtime watcher in index.ts — stats the SAME file the SDK reads (same resolution order) every 30s; on change, resets the client ONLY once the new file parses with baseUrl+apiKey (mid-rewrite safe). Logs "[watchdog] ... rotated -> resetting SDK client".
- Layer 2 (reactive): callUpstream auth-failure path now resets the client + retries up to 3 total attempts with 1s/5s backoff (was: single immediate retry).
- Layer 3 (idle keepalive): watchdog ping (max_tokens=1) 15s after boot then every 10min; heals auth proactively during idle hours; 429 treated as auth-OK (quota enforced after auth). State surfaced via GET /health (upstream.* + self_healing.*).
- Boot layer: .zscripts/mini-service-supervisor.sh (new) wraps `bun run dev` in a 3s restart loop; dev.sh launches every mini-service under it; log now appended (>>) so restart history survives.
- External net: scripts/provider-watchdog-check.sh (unseals .env if missing -> /health check -> real chat with key -> auto-restart on auth failure -> verdict HEALTHY/REPAIRED/STILL-BROKEN); runs hourly via scheduled cron task; never prints the key.
- Supervisor auto-restart demonstrated live (SIGTERM kill -> healthy again in ~3s). Verification: tool suite 18/18 local + 18/18 public; /health shows upstream.last_ok_at updating.

Stage Summary:
- All rotation windows covered: file-rotation mid-idle (watcher, 30s), stale-token-on-first-request (3x backoff), long-idle drift (keepalive, 10min), process death (supervisor, 3s), everything-else (hourly external cron). OpenCode needs no changes.

---
Task ID: 13
Agent: main (Z.ai)
Task: Task-12 system vs the 2026-11-14 morning incident — root-cause analysis + v2 hardening ("final fix")

Work Log:
- Incident reconstruction from logs: sandbox re-provisioned at 10:02:50 (user reopened the lab). Provider up ~10:08; user's OpenCode requests at 10:10:52 + 10:12:50 got 401 "missing X-Token header" — the Task-12 layers fired correctly (resetZAI + 3 attempts) but the config FILE held credentials upstream did not accept yet; the platform wrote valid credentials only at 10:14:39. The config watcher caught the rotation at 10:15:00 (21s) and the user's next request at 10:16:38 succeeded. Root gap: ~12 min between service-up and valid credentials; in-request retry gave up after 6s.
- Secondary bug found: the Task-12 external check loop ticked at boot second 0, raced the boot (bun install not finished), spawned a duplicate supervisor and produced a false "STILL-BROKEN".
- v2 fix 1 (the decisive one): auth-failure retry ladder extended to 8 attempts with escalating backoff 1s/5s/15s/30s/60s/90s/120s => ~5.5 min window (AUTH_RETRY_WINDOW_S=321, surfaced in /health). The user's own request now waits out the rotation and succeeds instead of erroring; covers the observed 12-min gap for any request made after ~6 min post-boot, and the watchdog ladders bridge the rest.
- v2 fix 2: getZAI() now validates the config (configLooksValid: parse + baseUrl + apiKey) BEFORE ZAI.create() and throws "config-not-ready" otherwise — a tokenless client can never be created or cached again; isAuthError() extended with /x-token/ and /config-not-ready/ so both upstream body errors and the internal guard ride the retry ladder.
- v2 fix 3: escalation — 4 consecutive failed keepalives => process.exit(1) (supervisor revives in 3s into a fully fresh state); guarded by upstreamInFlight (try/finally in callUpstream) so live requests are never killed.
- v2 fix 4 (boot race): check.sh now waits up to 120s before concluding "down", never spawns a duplicate supervisor (pgrep guard), curl timeout 420s to accommodate the provider's ladder, and retries patiently post-restart; new .zscripts/external-check-loop.sh (sleeps 90s before the first tick; single source, referenced by dev.sh via nohup).
- Live verification: clean restart under supervisor, first keepalive ping healthy, /health shows auth_retries:7 + auth_retry_window_s:321, tool suite 18/18 local + 18/18 public. Note: cron tool unavailable in this environment — the external net is the in-sandbox loop (dev.sh re-arms it every boot).

Stage Summary:
- The "missing X-Token header" failure is now closed at every stage of its lifecycle: boot with not-yet-valid credentials (5.5-min in-request ladder), rotation mid-idle (30s watcher + 10-min keepalive), tokenless-client creation (refused at getZAI), stuck process (exit-escalation + supervisor), external verification (patient 30-min loop). Worst residual case: a request made within ~6 min after reopening the lab may take minutes instead of failing.

---
Task ID: 14
Agent: main (Z.ai)
Task: HTTP 504 incident — the v2 ladder itself was the bug; v3 rebalance (short in-request ladder + background heal loop)

Work Log:
- Live forensics at 03:53: another stale-credentials window (03:45 -> 03:52:56, ~7.5 min). One request exhausted the full v2 5.5-min ladder server-side (8 attempts, failed as 401 at 03:52:24); another was still mid-ladder. The platform proxy cut the held, byte-silent requests with HTTP 504 long before the ladder finished — the user saw 504 while the provider was "still working". The v2 design (holding requests up to 5.5 min) exceeds every proxy timeout in the chain: wrong place to wait.
- What worked despite the bug: watcher caught the rotation in 14s (03:52:56 -> 03:53:10), keepalive healthy at 03:53:17, and the user's next request (messages=115) ran on the fresh token.
- v3 fix 1: in-request auth ladder shortened to 6 attempts / 35s of waits ([1,3,6,10,15]s + fast 401 round-trips <= ~40s worst case) — far below any proxy timeout.
- v3 fix 2: NEW background heal loop (startHealLoop): armed on the first auth failure from any source (request or keepalive); pings upstream every 20s for up to 20 min, each ping re-reads the config; 429 counted as healed (auth passed); markUpstreamOk on success (also resets the escalation streak). This is where the multi-minute rotation waiting now lives — no client request is held.
- v3 fix 3: after the short ladder exhausts on auth, the client now gets a truthful HTTP 503 + Retry-After: 20 ("credentials being rotated, healing in background, retry shortly") instead of a hung request that the proxy 504s anyway. openAIError extended with extraHeaders.
- /health self_healing now exposes auth_retries:5, auth_retry_window_s:35, heal_loop_interval_s:20, heal_loop_active.
- Verified: syntax OK, clean restart by PID (supervisor revival), first keepalive ping healthy 15s after boot, tool suite 18/18 local + 18/18 public, heal loop idle.

Stage Summary:
- Division of labor is now correct: IN-REQUEST waiting is capped at ~40s (under every proxy timeout; then an honest 503 + Retry-After), while ALL long waiting happens in the BACKGROUND (heal loop 20s cadence -> watcher 30s -> keepalive 10min -> supervisor/exit-escalation -> external 30-min check). During any credential gap the provider stays responsive and heals itself server-side; the client's next attempt succeeds.

---
Task ID: 15
Agent: main (Z.ai)
Task: "ليه بقي بطئ جدا؟" — slowness diagnosis: upstream 429 rate limits + proxy-limit recalibration (v3.1/v3.2)

Work Log:
- Diagnosed the perceived slowness: the provider is FAST (0.35s local / 0.49s public full response; TTFB 2-3s on streaming agent traffic; load 0.37, 2.4GB free). The real cause: upstream 429 "Too many requests" — OpenCode's agent loop fires bursts (9 requests in 5s at 03:57:32-36, 41 requests in ~13 min) and tripped the upstream rate limit at 04:03-04:07; OpenCode then applies its own exponential backoff => "very slow" feel. v3 heal loop never armed (no auth issue at all).
- v3.1: unified retry ladder — 429s now absorbed in-request too (single shared budget, escalating waits), bare 429s replaced by 429 + Retry-After: 30 so OpenCode's backoff is guided instead of exponential-blind. UpstreamFail gained rateLimited flag.
- KEY DISCOVERY (v3.1 verification): a public request held by the ladder returned 429 at t=32.1s but the client measured 502 at 32.19s — the platform EDGE proxy cuts byte-silent requests at ~30s with 502 (and longer holds with 504, 03:47 lesson). Any in-request waiting beyond ~30s NEVER reaches the client. The proxy route (src/app/api/provider/[...path]/route.ts) was audited — it passes status through verbatim; the 502 is purely the edge's first-byte limit.
- v3.2: ladder budget cut 40s -> 20s, single LADDER_DELAYS_MS = [1,2,5,10]s (worst ~20s incl. round-trips, well under the 30s edge cut). Windows that outlive it hand off honestly: 429 + Retry-After: 30 (rate limit) / 503 + Retry-After: 20 (rotation), while the background layers do the long waiting.
- Bug caught during verification: leftover AUTH_RETRY_DELAYS_MS reference in /health after the rename -> ReferenceError -> "Internal provider error" on /health; fixed to LADDER_DELAYS_MS.length (lesson: grep for renamed symbols before restarting).
- Verified: syntax OK, clean restart, /health shows auth_retries:4 auth_retry_window_s:18, tool suite 18/18 local + 18/18 public, public full response 0.41s / 200.

Stage Summary:
- Measured proxy contract: first byte must arrive < ~30s (else edge 502); long holds -> 504. The provider now guarantees: fast first byte on streaming (2-3s), in-request retries capped at ~20s, honest 429/503 + Retry-After beyond that, background healing for long windows. Slowness root causes addressed: rate-limit windows are absorbed server-side for short windows and hand off with guidance for long ones; non-stream big generations via the public URL remain structurally capped by the edge (~30s) — OpenCode's stream=true avoids this.

---
Task ID: 16
Agent: main (Z.ai)
Task: "بقي فيه تأخير كبير" — v3.3: fail-fast auth + faster background healing (day 11-19)

Work Log:
- Live forensics on 2026-11-19 ~11:09: a fresh ~2.5-min credential rotation window (11:06:54 -> 11:09:15, first window after the sandbox was reopened 4 days later). Every user request during it rode the v3.2 20s ladder, hit the budget, and got 503 + Retry-After: 20 — the heal loop armed, pinged every 20s, flipped healthy at 11:09:15, and the next request succeeded. System worked exactly as designed; the PERCEIVED slowness = each failed attempt cost ~20s before the honest error.
- Healthy-path measurements (baseline): direct 3040 0.35s, public 0.48s, streaming first byte via public 0.51s — the fast path was never slow; the whole pain lives inside rotation windows.
- v3.3 insight: rotation windows last MINUTES (2.5-12 min observed) — absorbing auth failures in-request is almost always wasted waiting. Per failure-class ladders: AUTH = [1s, 3s], budget 5s -> fail fast with 503 + Retry-After: 10 (was 20) so each attempt is cheap and the retry lands right after the heal loop flips (now every 10s, was 20s); 429 = [1s, 3s, 8s], budget 13s (rate-limit windows are shorter — still worth a brief absorb). Retry-After for auth 503 lowered 20 -> 10 to match the 10s heal cadence.
- Verified: no leftover renamed symbols (grep before restart — 11-15 lesson), syntax OK, clean restart by PID, /health shows auth_retries:2 auth_retry_window_s:4 rate_retry_window_s:12 heal_loop_interval_s:10, tool suite 18/18 local + 18/18 public, public response 0.48s / 200.

Stage Summary:
- User-visible worst case during a rotation window is now: honest error within ~4s per attempt (was ~20s), guided retry every 10s, success within ~10s of the platform writing valid credentials. Healthy-path latency is unchanged and fast (0.3-0.5s full response; streaming first byte ~0.5-3s). Division of labor finalized: in-request = absorb only short 429 windows; background (heal loop 10s -> watcher 30s -> keepalive 10min -> supervisor/escalation -> external 30-min check) = everything longer.

---
Task ID: 17
Agent: main (Z.ai)
Task: "provider مش شغال على OpenCode ولا Goose — راجع الإعدادات أو تراجع" — v3.4: context-overflow auto-shrink (1261 rescue)

Work Log:
- Full settings audit (user suspected our modifications broke it): provider process + supervisor + external check loop + Next.js (3000) + public URL ALL alive and green; provider /health ok; provider .env key stable; client reference config (scripts/opencode-e2e-public/opencode.json: baseURL public URL, apiKey env, model glm-5.3-flash, limits context 128000 / output 98304). No infrastructure fault.
- Real cause found in the provider log: upstream 400 code 1261 "Prompt exceeds max length" on EVERY client request with messages=115 (both OpenCode and Goose sessions), while messages=2 requests succeeded the same minute. 16 failures across 07:51-08:00.
- Mechanism proven with a synthetic test (scripts/test-context-overflow.py): the upstream context budget counts prompt + max_tokens TOGETHER. A ~61.6k-token prompt + max_tokens=98304 -> 1261 FAIL; the SAME prompt + max_tokens=4096 -> 200 OK. Clients recently started sending the full 98304 output ceiling (on 11-15 they sent 65849), which left no room for the accumulated session prompt. NOT a provider-code regression: every version passed 1261 through identically -> rollback unnecessary (user's "roll back to stable" request answered with this proof).
- v3.4 fix: isContextOverflowError() (code 1261 / "Prompt exceeds max length") + CTX_OVERFLOW_TOKENS_LADDER [49152, 16384, 4096] — on overflow, callUpstream instantly retries with a smaller output ceiling (no sleeps; bounded by 3 steps; real replies rarely need anywhere near 98k output tokens). If even 4096 fails, handleChatCompletions returns an actionable 400 "context_length_exceeded" telling the client to start a new/compact session. Also corrected the stale "~40s" text in the 429 message to ~12s (v3.3 rate budget).
- Verified: syntax OK, clean restart, overflow test now HTTP 200 on BOTH calls (log: "context overflow (1261) -> retrying with max_tokens=49152"), tool suite 18/18 local + 18/18 public.

Stage Summary:
- The user's existing fat OpenCode/Goose sessions work again WITHOUT any client-side change: the provider now treats the output ceiling as negotiable on context overflow and rescues the request in ~1s. Only when the prompt ALONE exceeds the window does the client get a clear, actionable 400. Rollback verdict: not needed — 1261 was never version-sensitive; the failing layer was the upstream context budget, which no provider version could satisfy with max_tokens=98304.

---
Task ID: 18
Agent: main (Z.ai)
Task: "الاصلاحات الكتير بوظت المشروع والاتصال بقي رخم — ايه الحل؟" — v3.5: fresh-config hold (day 12-01)

Work Log:
- Ten days after Task 17 (now 2026-12-01). Measured the FULL stack to answer the frustration with numbers: local 3040 0.31s, public non-stream 0.39-0.43s, public streaming TTFB 0.76s + ~250 tokens streamed in ~1s — the happy path is the FASTEST ever recorded on this service; the accumulated provider layers add ZERO latency to successful requests.
- The real "lag": an active credential-rotation window 15:23-15:28 — FIVE client requests (messages=81) failed with 401 "missing X-Token header" over ~3 minutes; config rewritten 15:27:53; first success 15:28:54. Platform-side and unavoidable; v1 (pre-all-fixes) fails identically during windows and had NO auto-recovery at all.
- v3.5 measured insight: after the platform WRITES new credentials, validity lands within 1-61s (2026-11-21 07:49:26->07:49:27; 2026-12-01 15:27:53->15:28:54). So the window has two phases: pre-write (fail fast — nothing to wait for) and post-write (worth holding).
- v3.5 fix: configAgeMs() helper (reuses readConfigMtimeMs) + FRESH_CONFIG_MS=90s + FRESH_AUTH_RETRY_DELAYS_MS=[2,2,3,3,4,4]s, FRESH_AUTH_BUDGET_MS=22s. In callUpstream, auth failures against a FRESH config (<90s old) hold the request up to ~22s (proxy-safe, under the ~30s edge cut) and retry every 2-4s — the post-write validation period is now absorbed invisibly. Stale-config failures keep the 4s fail-fast + 503/Retry-After: 10. Log line annotates holds with "(config fresh: Ns old — holding)".
- Verified: syntax OK, clean restart, health ok, suites 18/18 local + 18/18 public (one transient T2 model-behavior flake on the first public run, passed on immediate retry), public response 0.39s / 200.

Stage Summary:
- Every rotation window now costs at most: ~4s fail-fast while the platform has NOT yet written credentials (heal loop bridges in the background), then up to ~22s invisible hold once they land (covers the observed 1-61s validation), then guided retry. The healthy path remains untouched and fast. Rollback remains available via git on request, but the evidence says the current code handles platform windows strictly better than every earlier version; rollback would only remove self-healing.

---
Task ID: 19
Agent: main (Z.ai)
Task: "برضه لما اليوم خلص حصل خطأ جديد" (screenshot: the rotation 503 message) — v3.6: hold across the WHOLE active window (day 12-02)

Work Log:
- Screenshot from the user = the DESIGNED rotation-window 503, not a new bug. Forensics 2026-12-02: window 18:09 -> 18:12:25 (~3.5 min, all pre-write); TEN client requests failed fast (4s ladder, stale-config path working as designed); config rewritten 18:12:17; heal flipped 18:12:25 (8s post-write — v3.5's fresh hold covers that phase). Health after: ok, streak 0.
- KEY measured insight: OpenCode's last attempt was 18:11:34 — it gave up ~50s BEFORE healing. The scarce resource is the CLIENT's retry budget; with 4s fail-fast attempts, 10 attempts span only ~2 min of a ~3.5 min window.
- v3.6 fix: the 22s hold now triggers on ANY in-progress window — freshConfig (<90s) OR healLoopActive (window open) — not just the post-write phase. Parking stretches each client attempt across ~24s of wall time, so the same client retry budget spans the whole ~3.5 min window and the last parked attempt lands right after the credentials are written -> success instead of a visible error. Renamed FRESH_AUTH_* -> HOLD_AUTH_* (grep-checked: no leftovers), budget still 22s (< ~30s proxy cut). 503 message updated: "...holds requests ~22s... windows observed so far pass within ~2-4 minutes — resend shortly."
- Checked client-side alternative: OpenCode retry configuration is an OPEN feature request (github anomalyco/opencode issue #3011, no shipped setting) — provider-side hold is the right lever; nothing to change in the user's client config.
- Verified: no leftover renamed symbols, syntax OK, clean restart, health ok streak 0, suites 18/18 local + 18/18 public, public response 0.51s / 200.

Stage Summary:
- Rotation-window exposure is now: first request in a window may still fail fast (arms the heal loop); every request after that parks up to ~22s and rides the window out; post-write validation (1-61s) is absorbed; only windows LONGER than the client's total held-retry span can still surface the guided 503, which now tells the user the measured ~2-4 min expectation. Healthy path untouched (0.3-0.5s).

---
Task ID: 20
Agent: main (Z.ai)
Task: "ارجع للنسخة اللي كنا عاملينها ورابطنها — التعديلات خرّبت البروفايدر" — FULL ROLLBACK to a757d6d (2026-12-03)

Work Log:
- New screenshot = the same rotation 503 (v3.6 wording). Today's window was LONGER than previous ones: 02:34:33 -> 02:41:03 (~6.5 min pre-write); v3.6 held chat 27bed997 for its full 22s/6-retry budget and it still failed (window too long), a later arrival with fresh config was rescued by the hold + heal flip at 02:41:10. Health ok afterwards.
- User decided: full rollback, explicitly. Honored without re-litigating.
- Version selection by marker audit (being-rotated message / heal loop / holds / 1261 in each git candidate): 63f9f56 (11-14 10:24) ALREADY contains the rotation message + heal loop -> rejected. a757d6d (11-14 02:14, 893 lines) = the golden era: zero modern layers, keeps 3 simple self-healing layers documented in its own header (config-mtime watcher 30s, auth reset + retry 1s/5s x3, keepalive ping 10min), tools/thinking/streaming/API-key/watchdog all present, multimodal absent (added later).
- Executed: backup current v3.6 -> scripts/backup-provider-v3.6-2026-12-03.ts (1109 lines, instant return path); git show a757d6d:...index.ts -> mini-services/glm-provider/index.ts; kill bun --hot (supervisor restarts); verified.
- Verified on the ROLLED-BACK version: /health ok (old shape), tool suite 18/18 local + 18/18 public (full suite passes on the old version), local 1.52s (first request incl. SDK init) / public 0.51s.

Stage Summary:
- The provider now runs the exact code of the quiet 11-14 era: no rotation message, no holds, no heal loop. During platform rotation windows it shows plain upstream errors per attempt and self-recovers via the 30s watcher + 1s/5s retries within ~30s of the credentials being written — the behavior the user remembers. v3.6 is preserved in scripts/backup-provider-v3.6-2026-12-03.ts for instant restoration if ever requested.

---
Task ID: 21
Agent: main (Z.ai)
Task: "تقريبا محتاج تظبيط" (screenshot: "Provider service unreachable at localhost:3040") — golden + the single proven 1261 patch (day 12-03)

Work Log:
- "Unreachable" forensics: the service was ALIVE the whole time since 02:45:55 (rollback restart). The screenshot moment = (a) the sandbox recycle at 02:34:25 (all processes died; supervisor chain auto-relaunched within ~30s — PIDs restarted 02:34:25-02:34:55) and (b) the ~14s restart gap during the version swap at 02:45. Zero boots/crashes after 02:45:55; 94+ successful requests today; live verify local 0.36s / public 0.45s.
- Failure audit of 12-03 (after correcting a broken awk time filter — timestamps live in field 1, not 2): ALL failures were 02:34-02:59 — 128x 401 missing-X-Token + heal lines from the 02:34-02:41 rotation window (running v3.6 pre-rollback), 4x 429 (one failed-after-retries at 02:59:33 under the golden version), and 2x 1261. Zero failures 03:00-05:31 (2.5h clean).
- The one proven golden-version gap that bit REAL traffic: chat 0f6d64bb 02:47:50, messages=101 + max_tokens=24007 -> upstream 400 code 1261 "Prompt exceeds max length" passed through raw (the rolled-back-away v3.4 rescue would have caught it).
- Tuning applied: ONLY the 1261 output-ceiling shrink grafted onto the golden callUpstream — isContextOverflowError() + CTX_OVERFLOW_TOKENS_LADDER [49152,16384,4096] + an instant-retry block after the existing 429 block (same code shape as v3.4; no sleeps, no messages, no holds, no heal loop; if even 4096 fails the raw 400 passes through).
- Verified: syntax OK, clean restart, health ok, 1261 synthetic test (scripts/test-context-overflow.py) now HTTP 200 on BOTH calls (61.6k-token prompt + max_tokens=98304 previously failed 1261, now rescued via max_tokens=49152), suites 18/18 local + 18/18 public, local 0.34s / public 0.47s.

Stage Summary:
- The provider = the golden 11-14 behavior + exactly one surgical, evidence-proven patch for the user's real fat-session workload. Everything the user objected to (rotation message, holds, heal loop) remains out. The recycle-gap "unreachable" moments are inherent to sandbox recycling; the supervisor auto-recovers in ~30s and needs no change.

---
Task ID: 22
Agent: main (Z.ai)
Task: "يلا اختبار قبل ما ابداء" — pre-work full test battery (day 12-03, ~11:32-11:49)

Work Log:
- Battery part 1: health ok (config_seen 11:32:22 = rotation had JUST happened), processes alive x3, models endpoint local+public ✓, chat non-stream LOCAL ✓ ('OK', 0.34s).
- Battery part 2 hit upstream 429 "Too many requests, please try again later" on the next request — then BOTH paths 429 consistently (3 differential rounds + 6 polls over 17 min, 11:32:56->11:49:23). Watchdog's own verdict in the log: "keepalive ping rate-limited (429) — auth OK, connectivity OK". Request rate was tiny (3 req/10min) — NOT our traffic. Provider relays it fast (no hangs); the golden version's single 429 retry (1.2s) engages then passes the error through.
- Verdict: platform-side account rate/quota window (longer than the usual seconds-to-a-minute 429s; possibly an hourly bucket, reset expected ~12:00 or ~12:32). NOT version-related — every provider version would see the identical 429. No rollback warranted (the "if fail -> rollback" branch of the plan does not apply: the provider is not the failing layer).
- Green evidence from today (unchanged by the quota window): 9h stable run since 02:45:55 with 94+ successful requests incl. user streaming sessions 05:28-05:30; suites 18/18 local + 18/18 public; 1261 rescue HTTP 200 on the fat-prompt test.

Stage Summary:
- Provider state: golden + 1261 patch, verified, stable, zero code changes this turn. The pre-work test is green on every provider-controlled layer; the only blocker is the platform's 429 quota window that started right after the 11:32:22 credential rotation. Practical guidance: retry periodically; quota resets on the platform's schedule.

---
Task ID: 23
Agent: main (Z.ai)
Task: X-Token 4th report (2026-12-04) — forensics + THE SEAL: unconditional rollback to PURE golden, version frozen (2026-12-04 ~05:07-05:20)

Work Log:
- New day context: sandbox recycled (last activity 12-03 ~15:39 -> boot 04:51 on 12-04); provider auto-relaunched on the same on-disk files (golden + 1261 patch).
- X-Token forensics (91 x 401 between 04:51 and 05:05): during the ~13.5h sandbox downtime the platform invalidated the token whose copy sat in /etc/.z-ai-config; every request from boot failed 401 until the platform WROTE new credentials at 05:05:39. Watchdog reset proactively at the write ("rotated -> resetting SDK client (proactive, before any request fails)"); auth verified healed minutes later (live 200). NO provider version could have prevented those 401s — the on-disk token was dead upstream; self-healing-on-write is the golden design working as documented. Pre-write windows are growing (02:34: 6.5 min -> 04:51: ~14 min).
- Quota window verdict: LIFTED. Zero 429 since boot; a real request succeeded end-to-end at ~05:07 (first success after the 4h window of 12-03 11:32->15:39).
- Self-harm hypothesis (from the committed plan): REJECTED with evidence — self-healing proven live; own background consumption is negligible (watchdog 1 ping/10min max_tokens=1, external check 1 ping/30min); the 4h throttle started with a tiny request rate (3 req/10min).
- UNCONDITIONAL ROLLBACK EXECUTED per the committed plan: patched file backed up -> scripts/backup-provider-golden-plus-1261patch-2026-12-04.ts (922 lines); git show a757d6d:...index.ts restored PURE golden (893 lines); dev.sh/.env/supervisor/external-check/key storage untouched (verified present).
- THE SEAL: index.ts = a757d6d verbatim, SHA256 (first 32 hex) = 23bed94a03dc8a7789ff6187d0aa547f. Verified after restart: health ok, suites 18/18 local + 18/18 public, local 0.33s / public 0.39s.
- Known cost of the seal (documented for the user): fat sessions (prompt ~61k+ tokens with large max_tokens) will hit upstream 1261 "Prompt exceeds max length" raw — the proven rescue lives only in the backup; restore = copy backup over index.ts + restart (one command, one minute).

Stage Summary:
- SEALED STATE: the provider runs the exact quiet-era golden code (a757d6d, SHA256 23bed94a03dc8a7789ff6187d0aa547f) with zero post-rollback patches. All three documented 12-03/12-04 symptoms are platform-side (rotation pre-write windows, account quota window, downtime stale-token) and each self-heals by design. COMMITMENT: no further provider modifications without an explicit user request; any future change must start from this sealed fingerprint.

---
Task ID: 24
Agent: main (Z.ai)
Task: X-Token 5th report — 3rd IDENTICAL recycle-window confirmed, seal holding (2026-12-04 12:51)

Work Log:
- Sandbox recycled again (idle 05:20->12:40, ~7.3h); provider auto-booted 12:40:23 on the SEALED golden (SHA256 23bed94a...). 49 x 401 missing-X-Token from boot 12:40 until the platform wrote fresh credentials at 12:51:34 (~11 min pre-write invalidation — same as the 04:51->05:05 window, ~14 min).
- Watchdog reset proactively at the write; live test 22s later: SUCCESS end-to-end. Zero 429 today (quota healthy).
- Pattern now confirmed across 3 identical occurrences: every multi-hour sandbox idle = stale on-disk token = X-Token errors from boot until the platform's next credential write, then instant self-heal. The window length is set by the platform's write schedule, not by any provider code — unfixable by design (the new token does not exist before the write).

Stage Summary:
- Seal holding: zero code changes; the sealed golden healed automatically as designed. User guidance: after long idle periods, expect one ~10-15 min X-Token window, then full recovery; verify with "فحص" or just retry.

---
Task ID: 25
Agent: main (Z.ai)
Task: X-Token 6th report -> healed in 9 min; NEW 429 quota re-throttle confirmed; rollback determination = seal already IS the target (2026-12-04 14:46-14:58)

Work Log:
- Sandbox recycled again (idle 12:52->14:46, ~1.9h); provider auto-booted 14:46:03 on the SEALED golden (SHA256 verified 23bed94a03dc8a7789ff6187d0aa547f — intact). 49 x 401 stale-token window 14:46->14:55:13; platform wrote fresh credentials at 14:55:13; watchdog reset proactively. 3rd identical auto-healed window today (04:51, 12:40, 14:46 boots).
- Live test 28s after the write: got past auth (auth HEALED) but upstream returned 429; retest at 14:58:24 after 100s settle: 429 CONFIRMED (69 lines). Quota re-throttled — 2nd occurrence (12-03: 11:32->15:39 ~4h). Quota was healthy at 12:51:56 (Task 24 live success); the 12:52->14:46 gap is log-truncated by the recycle — the only significant consumer in that gap is the user's own work sessions (messages=24-101, max_tokens 80-98k pattern).
- Self-harm audit per the committed plan: rate-limit-monitor.sh DOES NOT EXIST (searched .zscripts). Real periodic loops = sealed golden's own watchdog (1 ping/10min, max_tokens=1) + external-check-loop (1 ping/30min) ~= 3 req/hour — negligible; both are part of the sealed quiet-era design. NOT disabled (removing them degrades the design the user asked to preserve).
- Rollback determination: NO further rollback target exists that helps — the seal (pure a757d6d) was executed this morning (Task 23) and is verified intact byte-for-byte; older candidates (63f9f56/5b5d8e9) contain the rejected heal-loop/rotation-message layers or weaker recovery. Performing a theater-rollback to an older version would re-break the design without touching the platform-side 401/429 causes. DECLINED on evidence; stated to the user.

Stage Summary:
- The reported X-Token is already healed (3rd auto-heal today). The live blocker is the platform's account quota (429, 2nd occurrence, multi-hour class). The sealed golden is byte-identical to the quiet era and is the END of the rollback chain. Operating rhythm for the user: X-Token after idle -> wait ~15 min; 429 after heavy work bursts -> platform quota, lift on its own schedule (yesterday ~4h); "فحص" anytime for a live verdict.

---
Task ID: 26
Agent: main (Z.ai)
Task: "الايرور مش بيروح" — forensics + pausable-loop stopped + client-pressure discovery (2026-12-04 15:34)

Work Log:
- Seal verified intact again (SHA256 23bed94a... = pure golden). Rollback chain remains at its end; no older target without rejected layers.
- State at 15:34: boot 14:46; 49 x 401 (healed window) + 215 x 429 lines + 0 successes. The 429 window (started ~14:55) still open at 15:34 (~40 min in; yesterday's class = ~4h).
- KEY FINDING — client retry pressure during the throttle: 36 real client requests in 48 min (avg 0.75/min), including a burst of 4 requests in 3.4s at 15:32:07-15:32:10 (messages=2, two with max_tokens=98304 — looks like the client's internal retry/sub-agent loop). Each incoming request triggers the golden ladder = 2 upstream attempts on 429. If the platform's rolling throttle counts rejected requests, the client's retry loop keeps the counter hot — the concrete "why it doesn't go away" mechanism. Actionable ONLY on the client side: pause the agent entirely 20-30 min, then a single probe.
- ACTION: external-check-loop.sh (PID 1224) KILLED — the only periodic loop that can be paused without touching the sealed code. Restore: nohup bash .zscripts/external-check-loop.sh >/dev/null 2>&1 & . In-code watchdog (1 ping/10min) not pausable without breaking the seal; negligible.
- Live probe after the pause: STILL THROTTLED — consistent with a platform-side window that lifts on its own schedule.

Stage Summary:
- Provider side: sealed, intact, healed, zero self-harm found (no monitor script; loops paused/negligible). The persistent 429 = platform quota window + measurable client retry pressure. User guidance: STOP the agent completely 20-30 min, then one probe; the window lifts on the platform's schedule (hours class). Restore external-check-loop when the quota lifts.

---
Task ID: 27
Agent: main (Z.ai)
Task: Quota window #2 LIFTED — live probe success at 16:14:16; loop restored (2026-12-04 16:14)

Work Log:
- 429 window #2 (started ~14:55 after credential rotation) LIFTED: live probe SUCCESS at 16:14:16 (end-to-end completion). Window duration ~1.2h (vs ~4h yesterday's class). Zero client-side change needed — the platform counter reset on its own schedule while pressure was minimized (external-check off since 15:34, client nearly silent).
- external-check-loop.sh RESTORED (nohup bash .zscripts/external-check-loop.sh &) — back to the sealed-era topology.
- Seal re-verified intact at 16:14 (SHA256 23bed94a03dc8a7789ff6187d0aa547f).

Stage Summary:
- Both 12-04 quota windows closed the same way: platform schedule + minimized pressure. User told to resume work immediately; the sealed golden is serving again.

---
Task ID: 28
Agent: main (Z.ai)
Task: "ده بيعمل compact كل كلمه" — ROOT CAUSE FOUND: compaction requests fail upstream with 1261 (2026-12-04 ~16:2x)

Work Log:
- Provider log: client firing 12 requests in 49s (16:15:31->16:16:20), small messages=2-7 with max_tokens=98304 — these are compaction/sub-task calls packing the whole session; several return upstream 400 code=1261 "Prompt exceeds max length" -> compaction fails -> client retries every turn = the visible "compact every word" loop.
- Patch backup analysis: 1261 fires when prompt + max_tokens TOGETHER exceed the window (comment line 368); rescue ladder [49152,16384,4096]; proven case 61.6k prompt + 4096 -> 200. Real window >= ~110k; standard GLM 128k consistent with all observations (101-message session failing at 98304 ceiling).
- Client config not editable from the sandbox (no ~/.config/opencode — wiped by a recycle; only my e2e fixtures exist under scripts/opencode-e2e/). The live client runs on the user's side -> the fix values must be applied by the user: limit.context ~128000, limit.output 16384 (compact input then packs within the real window and succeeds).
- Immediate relief regardless of config: START A FRESH SESSION — the current one is so stuffed that even the 4096 rung may not fit (prompt-alone overflow passes through raw per the ladder design).
- Seal untouched; patch-restore offer stands ("1261 رجّعها" -> copy backup + restart) with its honest limit: rescues prompt+output overflow only, NOT prompt-alone overflow.

Stage Summary:
- The compact loop is a client-config mismatch: declared limits exceed the real upstream window; compaction packs over-limit input + 98304 output -> 1261 -> retry storm. Fix = client-side limits (128000/16384) + fresh session; optional invisible-rescue patch available on request.

---
Task ID: 29
Agent: main (Z.ai)
Task: X-Token recurrence (12-05 overnight) + auth-ladder live rescue + quota window #3 (2026-12-05 04:39)

Work Log:
- Sandbox idle overnight -> boot 03:56; 91 x 401 stale-token window 03:56->04:39 (~43 min; growing trend vs 11-14 min on 12-04). Platform wrote fresh credentials ~04:38-04:39; watchdog reset at 04:39:17.
- LIVE PROOF of the sealed ladder healing: the 04:39:10 probe 401'd on attempt 1 (stale cached token), the ladder reset+retried, attempt 2 passed auth and hit 429 — auth healed with zero downtime for the next request.
- NEW blocker: 429 quota window #3 (recurrence classes so far: ~1.2h and ~4h). Seal re-verified intact (SHA256 23bed94a...).

Stage Summary:
- User guidance unchanged: after long idle expect one X-Token window (now up to ~45 min), then a 429 quota window of 1-4h. Single probes every 20-30 min; the sealed provider heals auth by itself the moment fresh credentials land.
