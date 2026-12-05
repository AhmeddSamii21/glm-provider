/**
 * diag-upstream-auth — one-shot fresh SDK instance against the CURRENT
 * /etc/.z-ai-config. Distinguishes "stale in-memory token in the provider"
 * from "token invalid platform-wide". Never prints any credential.
 */
import ZAI from "z-ai-web-dev-sdk";

const zai = await (ZAI as any).create();
try {
  const r: any = await zai.chat.completions.create({
    model: "glm-5.3-flash",
    messages: [{ role: "user", content: "Reply OK" }],
    max_tokens: 5,
    stream: false,
  });
  const content = r?.choices?.[0]?.message?.content ?? "";
  console.log("FRESH-INSTANCE RESULT: OK | model:", r?.model, "| content:", String(content).slice(0, 40));
} catch (e) {
  console.log("FRESH-INSTANCE RESULT: FAIL |", String(e).slice(0, 220));
}
