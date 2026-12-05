"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type Status = "checking" | "connected" | "disconnected";

const LABELS: Record<Status, string> = {
  checking: "جارٍ التحقق…",
  connected: "المزود متصل",
  disconnected: "المزود غير متصل",
};

export function StatusBadge() {
  const [status, setStatus] = useState<Status>("checking");

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const controller = new AbortController();

    const check = async () => {
      try {
        const res = await fetch("/api/provider/v1/models", { cache: "no-store", signal: controller.signal });
        if (!alive) return;
        setStatus(res.ok ? "connected" : "disconnected");
      } catch {
        if (alive) setStatus("disconnected");
      }
    };

    check();
    timer = setInterval(check, 20000);

    return () => {
      alive = false;
      if (timer) clearInterval(timer);
      controller.abort();
    };
  }, []);

  return (
    <Badge
      variant="outline"
      data-testid="provider-status"
      className={cn(
        "gap-1.5 rounded-full px-3 py-1 text-xs font-semibold",
        status === "connected" && "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
        status === "disconnected" && "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-400",
        status === "checking" && "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-block h-2 w-2 rounded-full",
          status === "connected" && "bg-emerald-500 animate-pulse",
          status === "disconnected" && "bg-red-500",
          status === "checking" && "bg-amber-500 animate-pulse"
        )}
      />
      {LABELS[status]}
    </Badge>
  );
}
