"use client";

import { useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Coins, FlaskConical, Gauge, Loader2, LockKeyhole, Send, Square } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useProviderConfig } from "@/hooks/use-provider-config";
import { cn } from "@/lib/utils";

interface UsageInfo {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

const QUICK_PROMPTS = [
  "اكتب دالة JavaScript تحسب مضروب العدد n",
  "اشرح الفرق بين REST و GraphQL في نقاط موجزة",
  "لخص أهم مميزات TypeScript في قائمة قصيرة",
  "اكتب قصيدة قصيرة عن البرمجة والقهوة",
];

function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} ث` : `${Math.round(ms)} م.ث`;
}

export function Playground() {
  const config = useProviderConfig();

  const [input, setInput] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [systemOpen, setSystemOpen] = useState(false);
  const [thinking, setThinking] = useState(false);

  const [streaming, setStreaming] = useState(false);
  const [output, setOutput] = useState("");
  const [reasoning, setReasoning] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const [ttftMs, setTtftMs] = useState<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const stop = () => {
    abortRef.current?.abort();
  };

  const send = async () => {
    const apiKey = config?.apiKey;
    const prompt = input.trim();
    if (!apiKey || !prompt || streaming) return;

    setStreaming(true);
    setOutput("");
    setReasoning("");
    setError(null);
    setStopped(false);
    setUsage(null);
    setTtftMs(null);
    setElapsedMs(null);

    const started = performance.now();
    const controller = new AbortController();
    abortRef.current = controller;

    const messages: Array<{ role: string; content: string }> = [];
    if (systemPrompt.trim()) messages.push({ role: "system", content: systemPrompt.trim() });
    messages.push({ role: "user", content: prompt });

    try {
      const res = await fetch("/api/provider/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: config?.model || "glm-5.3-flash",
          messages,
          stream: true,
          thinking: { type: thinking ? "enabled" : "disabled" },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let msg = `حدث خطأ غير متوقع (رمز ${res.status}).`;
        try {
          const j = await res.json();
          if (typeof j?.error?.message === "string" && j.error.message) msg = j.error.message;
        } catch {
          /* ignore */
        }
        if (res.status === 401) {
          msg = "المفتاح غير صالح أو مفقود (401) — تحقق من مفتاح API في بطاقة «معلومات الاتصال» ثم أعد المحاولة.";
        } else if (res.status === 429) {
          msg = "تجاوزت حد معدل الطلبات (429) — المزود يعيد المحاولة تلقائيًا مرة واحدة. انتظر قليلًا ثم أعد الإرسال.";
        } else if (res.status >= 500) {
          msg = "خطأ في خدمة المزود (5xx) — تأكد من تشغيل glm-provider ثم أعد المحاولة.";
        }
        setError(msg);
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        setError("تعذر بدء البث من الخادم.");
        return;
      }

      const decoder = new TextDecoder();
      let buffer = "";
      let text = "";
      let firstToken = true;

      // Manual SSE parser: split incoming bytes into lines, handle "data:" events.
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          try {
            const chunk = JSON.parse(data);
            const delta = chunk?.choices?.[0]?.delta;
            if (typeof delta?.reasoning_content === "string" && delta.reasoning_content) {
              setReasoning((prev) => prev + delta.reasoning_content);
            }
            if (typeof delta?.content === "string" && delta.content) {
              if (firstToken) {
                setTtftMs(performance.now() - started);
                firstToken = false;
              }
              text += delta.content;
              setOutput(text);
            }
            if (chunk?.usage) setUsage(chunk.usage);
          } catch {
            /* skip malformed chunk */
          }
        }
      }

      setElapsedMs(performance.now() - started);
      if (!text && !reasoning) setError("انتهى البث دون محتوى — أعد المحاولة.");
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        setElapsedMs(performance.now() - started);
        setStopped(true); // stopped by the user
      } else {
        setError("تعذر الاتصال بالمزود. تأكد من أن الخدمة تعمل (provider.log) ثم أعد المحاولة.");
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const canSend = Boolean(config?.apiKey) && Boolean(input.trim()) && !streaming;

  return (
    <Card className="min-w-0">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
              <FlaskConical className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ساحة التجربة المباشرة
            </CardTitle>
            <CardDescription className="text-xs sm:text-sm">اختبر البث الحقيقي token-by-token عبر واجهة المزود</CardDescription>
          </div>
          <div className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5">
            <Switch id="thinking-mode" checked={thinking} onCheckedChange={setThinking} aria-label="وضع التفكير" />
            <Label htmlFor="thinking-mode" className="cursor-pointer text-xs font-semibold">
              وضع التفكير
            </Label>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {/* Collapsible system prompt */}
        <Collapsible open={systemOpen} onOpenChange={setSystemOpen} className="min-w-0 rounded-lg border">
          <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-muted-foreground hover:text-foreground">
            <span>تعليمات النظام (System Prompt) — اختيارية</span>
            <span className="text-[10px]">{systemOpen ? "▲ إخفاء" : "▼ إظهار"}</span>
          </CollapsibleTrigger>
          <CollapsibleContent className="px-3 pb-3">
            <Textarea
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="مثال: أنت مساعد خبير في البرمجة، أجب بإيجاز وبأمثلة عملية…"
              className="min-h-20 resize-y text-sm"
              aria-label="تعليمات النظام"
            />
          </CollapsibleContent>
        </Collapsible>

        {/* Locked hint — key must be unlocked in ConnectionInfo first */}
        {config && !config.unlocked ? (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-800 dark:text-amber-300">
            <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>المفتاح مقفل لأسباب أمنية — أدخله مرة واحدة في بطاقة «معلومات الاتصال» لتجربة البث المباشر.</p>
          </div>
        ) : null}

        {/* Input */}
        <Textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && canSend) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="اكتب رسالتك هنا… (Enter للإرسال، Shift+Enter لسطر جديد)"
          className="min-h-24 resize-y text-sm"
          aria-label="نص الرسالة"
        />

        {/* Quick prompts */}
        <div className="flex flex-wrap gap-1.5" role="list" aria-label="اقتراحات سريعة">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              role="listitem"
              type="button"
              onClick={() => setInput(q)}
              disabled={streaming}
              className="rounded-full border bg-muted/50 px-3 py-1 text-[11px] text-muted-foreground transition-colors hover:border-emerald-500/50 hover:bg-emerald-500/10 hover:text-foreground disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2">
          <Button onClick={send} disabled={!canSend} className="flex-1 gap-2 bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-600">
            {streaming ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
            {streaming ? "جارٍ البث…" : "إرسال"}
          </Button>
          {streaming ? (
            <Button onClick={stop} variant="destructive" className="gap-2" aria-label="إيقاف البث">
              <Square className="h-4 w-4" aria-hidden="true" />
              إيقاف
            </Button>
          ) : null}
        </div>

        {/* Output */}
        {(output || reasoning || error || streaming || stopped) && (
          <div className="min-w-0 rounded-lg border" data-testid="playground-output">
            <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
              <span className="text-xs font-bold text-muted-foreground">الرد</span>
              {streaming ? (
                <span className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                  <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />
                  البث جارٍ…
                </span>
              ) : null}
            </div>

            <div className="thin-scrollbar max-h-96 overflow-y-auto p-3" dir="rtl">
              {error ? (
                <p className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm leading-relaxed text-red-700 dark:text-red-400" role="alert">
                  {error}
                </p>
              ) : null}

              {!error && reasoning ? (
                <details className="mb-3 rounded-md border bg-muted/40 p-2 text-xs">
                  <summary className="cursor-pointer select-none font-semibold text-muted-foreground">
                    مرحلة التفكير (reasoning) — اضغط للعرض
                  </summary>
                  <p className="mt-2 whitespace-pre-wrap leading-relaxed text-muted-foreground">{reasoning}</p>
                </details>
              ) : null}

              {!error && output ? (
                <>
                  <div className="md-output">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{output}</ReactMarkdown>
                  </div>
                  {streaming ? <span className="typing-caret" aria-hidden="true" /> : null}
                </>
              ) : null}

              {!error && !output && streaming ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <span className="typing-caret" aria-hidden="true" />
                  بانتظار أول رمز من المزود…
                </p>
              ) : null}

              {!streaming && stopped ? (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-300" role="status">
                  تم إيقاف البث بواسطة المستخدم.{output ? " تم الاحتفاظ بالجزء المعروض من الرد." : " لم يصل أي رمز بعد."}
                </p>
              ) : null}
            </div>

            {/* Usage + timing badges */}
            {!streaming && (usage || elapsedMs !== null) ? (
              <div className="flex flex-wrap gap-1.5 border-t px-3 py-2" data-testid="usage-badges">
                {usage?.prompt_tokens !== undefined ? (
                  <Badge variant="outline" className="gap-1 text-[11px]">
                    <Coins className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    رموز الإدخال: {usage.prompt_tokens}
                  </Badge>
                ) : null}
                {usage?.completion_tokens !== undefined ? (
                  <Badge variant="outline" className="gap-1 text-[11px]">
                    <Coins className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    رموز الإخراج: {usage.completion_tokens}
                  </Badge>
                ) : null}
                {usage?.total_tokens !== undefined ? (
                  <Badge variant="outline" className="gap-1 text-[11px]">
                    <Coins className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    الإجمالي: {usage.total_tokens}
                  </Badge>
                ) : null}
                {ttftMs !== null ? (
                  <Badge variant="outline" className="gap-1 text-[11px]">
                    <Gauge className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    أول رمز: {formatMs(ttftMs)}
                  </Badge>
                ) : null}
                {elapsedMs !== null ? (
                  <Badge variant="outline" className="gap-1 text-[11px]">
                    <Gauge className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    زمن الاستجابة: {formatMs(elapsedMs)}
                  </Badge>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
