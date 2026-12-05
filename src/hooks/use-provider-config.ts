"use client";

import { useEffect, useState } from "react";

export interface ProviderConfig {
  model: string;
  apiKey: string | null;
  apiKeyMasked: string | null;
  keyFingerprint: string | null;
  keyRequired: boolean;
  unlocked: boolean;
  error?: string;
}

const FALLBACK: ProviderConfig = {
  model: "glm-5.3-flash",
  apiKey: null,
  apiKeyMasked: null,
  keyFingerprint: null,
  keyRequired: true,
  unlocked: false,
};

/**
 * sessionStorage key holding the provider API key (client-only, per-tab session,
 * never persisted server-side). The /api/provider/config endpoint returns the full
 * key ONLY when the request presents a valid key — proof of possession.
 */
const STORAGE_KEY = "glm_provider_key";

/**
 * Module-level cache: ALL components share one request to /api/provider/config
 * no matter how many times the hook is used. unlock()/lock() refresh all subscribers.
 */
let cached: ProviderConfig | null = null;
let cachedPromise: Promise<ProviderConfig> | null = null;
const listeners = new Set<() => void>();

function storedKey(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function mapData(data: Record<string, unknown>): ProviderConfig {
  return {
    model: typeof data.model === "string" ? data.model : "glm-5.3-flash",
    apiKey: typeof data.apiKey === "string" && data.apiKey ? data.apiKey : null,
    apiKeyMasked: typeof data.apiKeyMasked === "string" ? data.apiKeyMasked : null,
    keyFingerprint: typeof data.keyFingerprint === "string" ? data.keyFingerprint : null,
    keyRequired: data.keyRequired !== false,
    unlocked: data.unlocked === true,
    error: typeof data.error === "string" ? data.error : undefined,
  };
}

function loadProviderConfig(force = false): Promise<ProviderConfig> {
  if (!cachedPromise || force) {
    const key = storedKey();
    const headers: Record<string, string> = {};
    if (key) headers["Authorization"] = `Bearer ${key}`;
    cachedPromise = fetch("/api/provider/config", { cache: "no-store", headers })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data: Record<string, unknown>): ProviderConfig => {
        const c = mapData(data);
        cached = c;
        return c;
      })
      .catch(() => ({ ...FALLBACK, error: "تعذر جلب إعدادات المزود" }));
  }
  return cachedPromise;
}

function notify() {
  for (const l of listeners) l();
}

/**
 * Verify a user-entered key against the config endpoint. On success the key is
 * kept in sessionStorage (client-only) and all components re-render unlocked.
 */
export async function unlockWithKey(key: string): Promise<{ ok: boolean; error?: string }> {
  const trimmed = key.trim();
  if (!trimmed) return { ok: false, error: "أدخل المفتاح أولاً" };
  try {
    const res = await fetch("/api/provider/config", {
      cache: "no-store",
      headers: { Authorization: `Bearer ${trimmed}` },
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = mapData(await res.json());
    if (data.unlocked && data.apiKey) {
      try {
        sessionStorage.setItem(STORAGE_KEY, trimmed);
      } catch {
        /* private mode — unlock works for this render only */
      }
      cached = data;
      cachedPromise = Promise.resolve(data);
      notify();
      return { ok: true };
    }
    return { ok: false, error: "المفتاح غير صحيح — تحقق منه وحاول مجددًا" };
  } catch {
    return { ok: false, error: "تعذر الاتصال بالخادم" };
  }
}

/** Forget the key held in this browser session. */
export function lockProvider() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  cached = null;
  cachedPromise = null;
  notify();
}

export function useProviderConfig(): ProviderConfig | null {
  const [config, setConfig] = useState<ProviderConfig | null>(cached);

  useEffect(() => {
    let alive = true;
    const listener = () => {
      loadProviderConfig(true).then((c) => {
        if (alive) setConfig(c);
      });
    };
    listeners.add(listener);
    loadProviderConfig().then((c) => {
      if (alive) setConfig(c);
    });
    return () => {
      alive = false;
      listeners.delete(listener);
    };
  }, []);

  return config;
}
