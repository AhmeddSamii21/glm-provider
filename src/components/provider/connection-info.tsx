"use client";

import { useState } from "react";
import { Check, Copy, Eye, EyeOff, KeyRound, Link2, ListOrdered, LockKeyhole, MessageSquareCode, ShieldAlert, Tag } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useProviderConfig, unlockWithKey } from "@/hooks/use-provider-config";
import { useOrigin } from "@/hooks/use-origin";
import { copyText } from "@/lib/clipboard";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

function RowCopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    const ok = await copyText(value);
    if (ok) {
      setCopied(true);
      toast.success(`تم نسخ ${label}`);
      setTimeout(() => setCopied(false), 1600);
    } else {
      toast.error("تعذر النسخ");
    }
  };
  return (
    <Button
      size="icon"
      variant="ghost"
      aria-label={`نسخ ${label}`}
      title={`نسخ ${label}`}
      onClick={onCopy}
      className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
    </Button>
  );
}

function InfoRow({
  icon,
  label,
  value,
  mono = true,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        {icon}
        <span>{label}</span>
      </div>
      <div className="flex min-w-0 items-center gap-1 rounded-lg border bg-muted/40 p-2">
        <code
          dir="ltr"
          className={cn(
            "min-w-0 flex-1 truncate text-left text-[12.5px] leading-relaxed",
            mono ? "font-mono" : "font-sans"
          )}
          title={value}
        >
          {value}
        </code>
        <RowCopyButton value={value} label={label} />
      </div>
    </div>
  );
}

export function ConnectionInfo() {
  const config = useProviderConfig();
  const origin = useOrigin();
  const [revealed, setRevealed] = useState(false);
  const [unlockInput, setUnlockInput] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const locked = Boolean(config) && !config!.unlocked;

  const onUnlock = async () => {
    setUnlocking(true);
    setUnlockError(null);
    const res = await unlockWithKey(unlockInput);
    setUnlocking(false);
    if (res.ok) {
      setUnlockInput("");
      toast.success("تم فتح القفل — المفتاح محفوظ في هذه الجلسة فقط");
    } else {
      setUnlockError(res.error ?? "فشل فتح القفل");
    }
  };

  const apiKey = config?.apiKey ?? null;
  const model = config?.model ?? "glm-5.3-flash";
  const baseUrl = origin ? `${origin}/api/provider/v1` : "";
  const chatEndpoint = origin ? `${origin}/api/provider/v1/chat/completions` : "";
  const maskedKey = apiKey ? `${apiKey.slice(0, 7)}${"•".repeat(12)}` : "••••••••••••";

  const onToggleReveal = () => {
    setRevealed((r) => !r);
    if (!revealed) toast.info("تم كشف المفتاح — لا تشاركه مع أي شخص");
  };

  const clineSteps = [
    "افتح Cline ثم اذهب إلى الإعدادات (Settings) ← قسم Providers.",
    "اختر المزوّد: OpenAI Compatible.",
    `الصق Base URL: ${baseUrl || "…"}`,
    `الصق مفتاح API: ${apiKey || "…"}`,
    `اكتب معرّف الموديل: ${model}`,
    "احفظ الإعدادات وابدأ المحادثة مباشرة — سيعمل من أول محاولة دون أي تعديل يدوي على max_tokens.",
  ];

  return (
    <Card className="min-w-0">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
          <KeyRound className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          معلومات الاتصال
        </CardTitle>
        <CardDescription className="text-xs sm:text-sm">
          كل ما تحتاجه لربط أي عميل متوافق مع OpenAI بالمزود
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* API key */}
        <div className="min-w-0">
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            <span>مفتاح API</span>
          </div>
          <div className="flex min-w-0 items-center gap-1 rounded-lg border bg-muted/40 p-2">
            <code dir="ltr" className="min-w-0 flex-1 truncate text-left font-mono text-[12.5px]" title={revealed && apiKey ? apiKey : "مفتاح مخفي"}>
              {locked && config?.apiKeyMasked ? config.apiKeyMasked : apiKey ? (revealed ? apiKey : maskedKey) : "جارٍ التحميل…"}
            </code>
            {!locked && apiKey ? (
              <>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={revealed ? "إخفاء المفتاح" : "كشف المفتاح"}
                  title={revealed ? "إخفاء" : "كشف"}
                  onClick={onToggleReveal}
                  className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
                >
                  {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </Button>
                <RowCopyButton value={apiKey} label="المفتاح" />
              </>
            ) : null}
          </div>

          {locked ? (
            <div className="mt-2 space-y-2 rounded-lg border p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  المفتاح مخفي لأسباب أمنية{config?.keyFingerprint ? ` — بصمة SHA-256: ${config.keyFingerprint.slice(0, 8)}` : ""}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                الصق المفتاح مرة واحدة للتحقق وعرضه. يُحفظ في متصفحك فقط (sessionStorage) ولا يُخزَّن على الخادم.
              </p>
              <div className="flex items-center gap-1.5">
                <Input
                  dir="ltr"
                  type="password"
                  value={unlockInput}
                  onChange={(e) => setUnlockInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") onUnlock();
                  }}
                  placeholder="sk-…"
                  className="h-8 flex-1 font-mono text-xs"
                  aria-label="أدخل مفتاح API لفتح القفل"
                />
                <Button size="sm" onClick={onUnlock} disabled={unlocking || !unlockInput.trim()} className="h-8 shrink-0">
                  {unlocking ? "جارٍ التحقق…" : "فتح القفل"}
                </Button>
              </div>
              {unlockError ? <p className="text-xs font-semibold text-red-600 dark:text-red-400">{unlockError}</p> : null}
            </div>
          ) : null}
        </div>

        <InfoRow icon={<Link2 className="h-3.5 w-3.5" aria-hidden="true" />} label="Base URL" value={baseUrl || "جارٍ التحميل…"} />
        <InfoRow
          icon={<MessageSquareCode className="h-3.5 w-3.5" aria-hidden="true" />}
          label="نقطة نهاية المحادثات (chat/completions)"
          value={chatEndpoint || "جارٍ التحميل…"}
        />
        <InfoRow icon={<Tag className="h-3.5 w-3.5" aria-hidden="true" />} label="معرّف الموديل (Model ID)" value={model} />

        {/* max_tokens note */}
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-800 dark:text-amber-300">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            <span className="font-bold">لا حاجة لأي تعديل يدوي على max_tokens:</span> إذا أرسل Cline أو أي عميل قيمة أكبر من{" "}
            <span dir="ltr" className="font-mono">98304</span> (مثل <span dir="ltr" className="font-mono">128000</span> الافتراضية)، فإن المزود يقوم بتقليصها تلقائيًا إلى الحد الأقصى المسموح{" "}
            <span dir="ltr" className="font-mono">98304</span> ويعمل بشكل طبيعي.
          </p>
        </div>

        {/* Cline guide */}
        <div className="min-w-0 rounded-lg border p-3">
          <div className="mb-2 flex items-center gap-1.5 text-sm font-bold">
            <ListOrdered className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            كيف تستخدمه في Cline؟
          </div>
          <ol className="list-decimal space-y-1.5 ps-5 text-xs leading-relaxed text-muted-foreground" dir="rtl">
            {clineSteps.map((step, i) => (
              <li key={i} className="min-w-0 break-words">
                {step}
              </li>
            ))}
          </ol>
        </div>
      </CardContent>
    </Card>
  );
}
