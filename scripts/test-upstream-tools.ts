/**
 * Standalone probe: does the z-ai-web-dev-sdk upstream accept native OpenAI
 * tools/tool_choice and return native tool_calls + tool-role messages?
 * Run from /home/z/my-project (where z-ai-web-dev-sdk is installed).
 */
import ZAI from "z-ai-web-dev-sdk";

const tools = [
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a file from the local filesystem",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Absolute file path" } },
        required: ["path"],
      },
    },
  },
];

function line(s: unknown): string {
  return String(s).slice(0, 600);
}

async function main() {
  const zai = await (ZAI as any).create();

  console.log("=== T1: non-stream, tools + tool_choice ===");
  try {
    const r: any = await zai.chat.completions.create({
      model: "glm-5.3-flash",
      messages: [{ role: "user", content: "Call the read_file tool to read /etc/hostname. Do not answer in plain text." }],
      tools,
      tool_choice: "auto",
      stream: false,
    });
    console.log(line(JSON.stringify(r)));
  } catch (e) {
    console.log("T1 UPSTREAM ERROR:", line(e));
  }

  console.log("=== T2: multi-turn, native assistant tool_calls + tool role ===");
  try {
    const r2: any = await zai.chat.completions.create({
      model: "glm-5.3-flash",
      messages: [
        { role: "user", content: "Call the read_file tool to read /etc/hostname. Do not answer in plain text." },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "call_probe_1", type: "function", function: { name: "read_file", arguments: '{"path":"/etc/hostname"}' } },
          ],
        },
        { role: "tool", tool_call_id: "call_probe_1", content: "sandbox-host-12345" },
      ],
      tools,
      tool_choice: "auto",
      stream: false,
    });
    console.log(line(JSON.stringify(r2)));
  } catch (e) {
    console.log("T2 UPSTREAM ERROR:", line(e));
  }

  console.log("=== T3: stream=true with tools (raw chunk shapes) ===");
  try {
    const s: any = await zai.chat.completions.create({
      model: "glm-5.3-flash",
      messages: [{ role: "user", content: "Call the read_file tool to read /etc/hostname. Do not answer in plain text." }],
      tools,
      tool_choice: "auto",
      stream: true,
    });
    if (s instanceof ReadableStream) {
      const reader = (s as ReadableStream<Uint8Array>).getReader();
      const dec = new TextDecoder();
      let buf = "";
      let shown = 0;
      while (shown < 12) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const l of lines) {
          if (l.trim()) {
            console.log(line(l));
            shown++;
          }
        }
      }
      try {
        await reader.cancel();
      } catch {}
    } else {
      console.log("T3: upstream returned non-stream object:", line(JSON.stringify(s)));
    }
  } catch (e) {
    console.log("T3 UPSTREAM ERROR:", line(e));
  }
}

main().catch((e) => {
  console.error("fatal:", e);
  process.exit(1);
});
