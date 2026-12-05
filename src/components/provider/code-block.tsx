"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";
import { toast } from "sonner";

interface CodeBlockProps {
  code: string;
  /** aria-label / title describing the block */
  label?: string;
  maxHeightClass?: string;
}

export function CodeBlock({ code, label, maxHeightClass = "max-h-72" }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    const ok = await copyText(code);
    if (ok) {
      setCopied(true);
      toast.success("تم نسخ الكود");
      setTimeout(() => setCopied(false), 1600);
    } else {
      toast.error("تعذر النسخ — انسخ النص يدويًا");
    }
  };

  return (
    <div className="group relative rounded-lg border bg-zinc-950 dark:bg-zinc-900/70" dir="ltr">
      <Button
        size="icon"
        variant="ghost"
        aria-label={copied ? "تم النسخ" : "نسخ الكود"}
        title="نسخ"
        onClick={onCopy}
        className="absolute top-1.5 right-1.5 z-10 h-7 w-7 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
      </Button>
      <pre
        aria-label={label}
        className={`thin-scrollbar ${maxHeightClass} overflow-auto p-3 pe-10 text-left font-mono text-[12.5px] leading-relaxed text-zinc-100`}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}
