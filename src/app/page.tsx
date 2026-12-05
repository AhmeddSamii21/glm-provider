import { Zap } from "lucide-react";
import { StatusBadge } from "@/components/provider/status-badge";
import { ThemeToggle } from "@/components/provider/theme-toggle";
import { Playground } from "@/components/provider/playground";
import { ConnectionInfo } from "@/components/provider/connection-info";
import { QuickIntegration } from "@/components/provider/quick-integration";

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-2 px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            >
              <Zap className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold leading-tight sm:text-base">موفر GLM-5.3-Flash</h1>
              <p className="hidden text-[11px] leading-tight text-muted-foreground sm:block">
                واجهة متوافقة مع OpenAI API — بث حقيقي SSE
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <StatusBadge />
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Main */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-3 py-5 sm:px-6 sm:py-8">
        {/* Hero */}
        <section className="mb-5 sm:mb-7">
          <h2 className="text-xl font-extrabold leading-snug sm:text-2xl">
            اربط أي عميل OpenAI بنموذج{" "}
            <span dir="ltr" className="font-mono text-emerald-600 dark:text-emerald-400">
              glm-5.3-flash
            </span>{" "}
            فورًا
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
            مزود API متوافق تمامًا مع OpenAI يعمل بحسابك الحالي — بدون إدارة مفاتيح خارجية. يدعم البث الحقيقي SSE،
            ويقوم تلقائيًا بتقليص max_tokens إلى الحد المسموح، مع إعادة محاولة ذكية عند الضغط.
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
            <span className="rounded-full border bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-400">
              بث SSE حقيقي
            </span>
            <span className="rounded-full border bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-400">
              تقليص تلقائي لـ max_tokens (98304)
            </span>
            <span className="rounded-full border bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-400">
              شفافية served_model
            </span>
            <span className="rounded-full border bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-400">
              شفاء ذاتي عند فشل المصادقة
            </span>
          </div>
        </section>

        <div className="grid min-w-0 grid-cols-1 items-start gap-4 sm:gap-5 lg:grid-cols-5">
          <div className="min-w-0 lg:col-span-3">
            <Playground />
          </div>
          <div className="min-w-0 space-y-4 sm:space-y-5 lg:col-span-2">
            <ConnectionInfo />
            <QuickIntegration />
          </div>
        </div>
      </main>

      {/* Sticky footer */}
      <footer className="mt-auto border-t bg-muted/30">
        <div className="mx-auto w-full max-w-6xl px-3 py-4 text-center text-xs leading-relaxed text-muted-foreground sm:px-6">
          <p>
            موفر OpenAI متوافق لـ GLM — مبني على Next.js + Bun — مدعوم بواسطة Z.ai
          </p>
          <p className="mt-1">
            الخدمة الداخلية تعمل على المنفذ <span dir="ltr" className="font-mono">3040</span> ويتم الوصول إليها عبر{" "}
            <span dir="ltr" className="font-mono">/api/provider/v1</span> فقط
          </p>
        </div>
      </footer>
    </div>
  );
}
