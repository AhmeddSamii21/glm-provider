"use client";

import { useTheme } from "next-themes";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * CSS-driven icons: both icons are always rendered; visibility is controlled
 * purely by CSS (.dark rules in globals.css) => zero hydration issues.
 */
export function ThemeToggle() {
  const { setTheme, resolvedTheme } = useTheme();

  return (
    <Button
      variant="outline"
      size="icon"
      className="h-9 w-9"
      aria-label="تبديل المظهر بين الفاتح والداكن"
      title="تبديل المظهر"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
    >
      <Sun className="sun-icon h-4 w-4" aria-hidden="true" />
      <Moon className="moon-icon h-4 w-4" aria-hidden="true" />
    </Button>
  );
}
