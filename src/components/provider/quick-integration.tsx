"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CodeBlock } from "@/components/provider/code-block";
import { useProviderConfig } from "@/hooks/use-provider-config";
import { useOrigin } from "@/hooks/use-origin";
import { PlugZap } from "lucide-react";

export function QuickIntegration() {
  const config = useProviderConfig();
  const origin = useOrigin();

  const apiKey = config?.apiKey ?? "";
  const model = config?.model ?? "glm-5.3-flash";
  const ready = Boolean(origin) && Boolean(apiKey);

  const baseUrl = origin ? `${origin}/api/provider/v1` : "";
  const endpoint = baseUrl ? `${baseUrl}/chat/completions` : "";

  const clineConfig = [
    `Provider: OpenAI Compatible`,
    `Base URL: ${baseUrl}`,
    `API Key:  ${apiKey}`,
    `Model:    ${model}`,
  ].join("\n");

  const curlCode = `curl -N "${endpoint}" \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${model}",
    "messages": [
      {"role": "user", "content": "مرحباً، عرّف نفسك بجملة واحدة"}
    ],
    "stream": true
  }'`;

  const pythonCode = `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKey}",
)

stream = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "مرحباً"}],
    stream=True,
)

for chunk in stream:
    if chunk.choices and chunk.choices[0].delta.content:
        print(chunk.choices[0].delta.content, end="", flush=True)
print()`;

  const nodeCode = `const res = await fetch("${endpoint}", {
  method: "POST",
  headers: {
    "Authorization": "Bearer ${apiKey}",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "${model}",
    messages: [{ role: "user", content: "مرحباً" }],
    stream: true,
  }),
});

const reader = res.body.getReader();
const decoder = new TextDecoder();
let buffer = "";

while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  for (const line of buffer.split("\\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const data = trimmed.slice(5).trim();
    if (data === "[DONE]") break;
    try {
      const chunk = JSON.parse(data);
      const delta = chunk.choices?.[0]?.delta?.content;
      if (delta) process.stdout.write(delta);
    } catch {}
  }
}`;

  return (
    <Card className="min-w-0">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
          <PlugZap className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          تكامل سريع
        </CardTitle>
        <CardDescription className="text-xs sm:text-sm">
          أمثلة جاهزة للنسخ مبنية على رابطك ومفتاحك الحقيقيين
        </CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        {ready ? (
          <Tabs defaultValue="cline" className="min-w-0 gap-3">
            <TabsList className="grid w-full grid-cols-4 h-auto">
              <TabsTrigger value="cline" className="text-[11px] sm:text-xs px-1">Cline</TabsTrigger>
              <TabsTrigger value="curl" className="text-[11px] sm:text-xs px-1">curl</TabsTrigger>
              <TabsTrigger value="python" className="text-[11px] sm:text-xs px-1">Python</TabsTrigger>
              <TabsTrigger value="node" className="text-[11px] sm:text-xs px-1">Node.js</TabsTrigger>
            </TabsList>

            <TabsContent value="cline" className="mt-0 min-w-0">
              <p className="mb-2 text-xs leading-relaxed text-muted-foreground">
                في Cline: اختر المزوّد <span className="font-bold text-foreground">OpenAI Compatible</span> ثم انسخ القيم التالية حرفيًا:
              </p>
              <CodeBlock code={clineConfig} label="إعدادات Cline" maxHeightClass="max-h-44" />
            </TabsContent>

            <TabsContent value="curl" className="mt-0 min-w-0">
              <p className="mb-2 text-xs leading-relaxed text-muted-foreground">
                بث فوري عبر <span dir="ltr" className="font-mono">-N</span> (بدون تخزين مؤقت):
              </p>
              <CodeBlock code={curlCode} label="مثال curl" maxHeightClass="max-h-80" />
            </TabsContent>

            <TabsContent value="python" className="mt-0 min-w-0">
              <p className="mb-2 text-xs leading-relaxed text-muted-foreground">
                يتطلب <span dir="ltr" className="font-mono">pip install openai</span> — البث عبر OpenAI SDK:
              </p>
              <CodeBlock code={pythonCode} label="مثال Python" maxHeightClass="max-h-80" />
            </TabsContent>

            <TabsContent value="node" className="mt-0 min-w-0">
              <p className="mb-2 text-xs leading-relaxed text-muted-foreground">
                بدون أي مكتبات — fetch مدمج مع محلل SSE يدوي:
              </p>
              <CodeBlock code={nodeCode} label="مثال Node.js" maxHeightClass="max-h-80" />
            </TabsContent>
          </Tabs>
        ) : (
          <div className="flex h-32 items-center justify-center px-4 text-center text-xs text-muted-foreground">
            {config && !config.unlocked
              ? "المفتاح مقفل لأسباب أمنية — أدخله مرة واحدة في بطاقة «معلومات الاتصال» لعرض الأمثلة بمفتاحك الحقيقي."
              : "جارٍ تحميل إعدادات الاتصال…"}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
