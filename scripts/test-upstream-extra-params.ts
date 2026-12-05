/**
 * Probe: does the upstream accept parallel_tool_calls and stream_options?
 * Informs whether the provider should forward them or keep dropping them.
 */
import ZAI from "z-ai-web-dev-sdk";

async function main() {
  const zai = await (ZAI as any).create();
  const base = {
    model: "glm-5.3-flash",
    messages: [{ role: "user", content: "Say ok" }],
    max_tokens: 10,
  };

  console.log("=== P1: parallel_tool_calls + stream_options, non-stream ===");
  try {
    const r = await zai.chat.completions.create({ ...base, parallel_tool_calls: true, stream_options: { include_usage: true }, stream: false });
    console.log("ACCEPTED:", JSON.stringify(r).slice(0, 200));
  } catch (e) {
    console.log("REJECTED:", String(e).slice(0, 300));
  }

  console.log("=== P2: stream_options on streaming ===");
  try {
    const s = await zai.chat.completions.create({ ...base, stream_options: { include_usage: true }, stream: true });
    if (s instanceof ReadableStream) {
      const reader = s.getReader();
      const dec = new TextDecoder();
      let seen = 0;
      while (seen < 40) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const line of dec.decode(value, { stream: true }).split("\n")) {
          if (line.trim()) {
            console.log(line.slice(0, 160));
            seen++;
          }
        }
      }
      try { await reader.cancel(); } catch {}
    } else {
      console.log("non-stream object:", JSON.stringify(s).slice(0, 200));
    }
  } catch (e) {
    console.log("REJECTED:", String(e).slice(0, 300));
  }
}

main().catch((e) => { console.error("fatal:", e); process.exit(1); });
