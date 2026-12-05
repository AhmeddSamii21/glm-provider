/**
 * unseal-provider-key — boot-time restore of mini-services/glm-provider/.env
 * from the committed sealed blob (key.sealed), using the platform-managed
 * /etc/.z-ai-config credential as decryption key material.
 *
 * Behavior:
 *  - .env already contains a key whose fingerprint matches the blob -> no-op (idempotent).
 *  - .env missing / keyless / mismatched -> atomically write .env (mode 600).
 *  - Any failure -> clear stderr message, exit 1. Caller (boot script) logs a WARN;
 *    the provider then fails fast instead of serving 401s.
 *
 * Never prints or logs the key — fingerprints only.
 */
import { existsSync, readFileSync, writeFileSync, renameSync, chmodSync, statSync } from "node:fs";
import { createHash, createDecipheriv } from "node:crypto";
import path from "node:path";

// cwd-independent: resolve everything relative to THIS script's location (.zscripts/ -> project root)
const ROOT = path.resolve(import.meta.dir, "..");
const SEALED_PATH = path.join(ROOT, "mini-services/glm-provider/key.sealed");
const ENV_PATH = path.join(ROOT, "mini-services/glm-provider/.env");
const ZAI_CONFIG = "/etc/.z-ai-config";

function fp(v: string): string {
  return createHash("sha256").update(v).digest("hex").slice(0, 12);
}
function envKeyFingerprint(): string | null {
  if (!existsSync(ENV_PATH)) return null;
  for (const line of readFileSync(ENV_PATH, "utf-8").split("\n")) {
    const m = line.match(/^\s*PROVIDER_API_KEY\s*=\s*(\S+)\s*$/);
    if (m) return fp(m[1].replace(/^["']|["']$/g, ""));
  }
  return null;
}

try {
  const blob = JSON.parse(readFileSync(SEALED_PATH, "utf-8"));
  const cfg = JSON.parse(readFileSync(ZAI_CONFIG, "utf-8"));
  const accountCred = String(cfg.apiKey || "");
  if (!accountCred) {
    console.error("[unseal] FAIL: /etc/.z-ai-config has no apiKey field");
    process.exit(1);
  }

  const kek = createHash("sha256").update(`glm-provider-seal-v1:${accountCred}`).digest();
  const decipher = createDecipheriv("aes-256-gcm", kek, Buffer.from(blob.iv, "base64"));
  decipher.setAuthTag(Buffer.from(blob.tag, "base64"));
  let key: string;
  try {
    key = Buffer.concat([decipher.update(Buffer.from(blob.ct, "base64")), decipher.final()]).toString("utf-8");
  } catch {
    console.error(
      "[unseal] FAIL: decryption failed (auth tag mismatch). The platform credential in /etc/.z-ai-config " +
        "has changed since sealing. Recovery: generate a new key, update OpenCode, re-run scripts/seal-provider-key.ts, commit."
    );
    process.exit(1);
  }

  if (fp(key) !== blob.fp) {
    console.error("[unseal] FAIL: decrypted key fingerprint mismatch (corrupt blob?)");
    process.exit(1);
  }

  const current = envKeyFingerprint();
  if (current === blob.fp && existsSync(ENV_PATH) && (statSync(ENV_PATH).mode & 0o777) === 0o600) {
    console.log(`[unseal] OK: .env already present and correct (key_sha12=${blob.fp}) — no changes`);
    process.exit(0);
  }

  const tmp = ENV_PATH + ".tmp";
  writeFileSync(tmp, `PROVIDER_API_KEY=${key}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, ENV_PATH);
  console.log(`[unseal] OK: restored .env from sealed blob (key_sha12=${blob.fp}, mode 600)`);
  process.exit(0);
} catch (e) {
  console.error(`[unseal] FAIL: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
