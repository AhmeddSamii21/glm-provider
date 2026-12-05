"use client";

import { useSyncExternalStore } from "react";

const emptySubscribe = () => () => {};

/**
 * Hydration-safe origin: server snapshot is "" and the client snapshot reads
 * window.location.origin — the value only becomes real after hydration,
 * so origin-dependent code snippets never cause hydration mismatches.
 */
export function useOrigin(): string {
  return useSyncExternalStore(
    emptySubscribe,
    () => (typeof window !== "undefined" ? window.location.origin : ""),
    () => ""
  );
}
