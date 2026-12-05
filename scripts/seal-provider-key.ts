/**
 * seal-provider-key — one-time sealing of the provider API key into a committable blob.
 *
 * Encryption key material = SHA-256("glm-provider-seal-v1:" + account credential from
 * /etc/.z-ai-config). That file is platform-managed, survives re-provisioning, and is
 * NEVER written to git or logs. The committed blob is AES-256-GCM ciphertext: useless
 * without the platform credential file.
 *
 * Output: mini-services/glm-provider/key.sealed  (JSON: v, alg, iv, ct, fp)
 * fp is a sha256 PREFIX (12 hex) of the key — a fingerprint, not a secret.
 *
 * Prints fingerprints only. Never prints or logs the key.
 */
import { readFileSync, writeFileSync, renameSync, chmodSync } from "node:fs";
import { createHash, createCipheriv, randomBytes } from "node:crypto";

const ENV_PATH = "mini-services/glm-provider/.env";
const SEALED_PATH = "mini-services/glm-provider/key.sealed";
const ZAI_CONFIG = "/etc/.z-ai-config";

function fp(v: string): string {
  return createHash("sha256").update(v).digest("hex").slice(0, 12);
}

// --- read provider key from .env
let providerKey = "";
for (const line of readFileSync(ENV_PATH, "utf-8").split("\n")) {
  const m = line.match(/^\s*PROVIDER_API_KEY\s*=\s*(\S+)\s*$/);
  if (m) providerKey = m[1].replace(/^["']|["']$/g, "");
}
if (!providerKey) {
  console.error("[seal] FAIL: no PROVIDER_API_KEY in .env — nothing to seal");
  process.exit(1);
}

// --- read platform credential (never printed)
let accountCred = "";
try {
  const cfg = JSON.parse(readFileSync(ZAI_CONFIG, "utf-8"));
  accountCred = String(cfg.apiKey || "");
} catch (e) {
  console.error(`[seal] FAIL: cannot read ${ZAI_CONFIG}: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
if (!accountCred) {
  console.error("[seal] FAIL: /etc/.z-ai-config has no apiKey field");
  process.exit(1);
}

// --- AES-256-GCM seal
const kek = createHash("sha256").update(`glm-provider-seal-v1:${accountCred}`).digest();
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", kek, iv);
const ct = Buffer.concat([cipher.update(providerKey, "utf-8"), cipher.final()]);
const tag = cipher.getAuthTag();

const blob = JSON.stringify({
  v: 1,
  alg: "AES-256-GCM",
  iv: iv.toString("base64"),
  ct: ct.toString("base64"),
  tag: tag.toString("base64"),
  fp: fp(providerKey),
});

const tmp = SEALED_PATH + ".tmp";
writeFileSync(tmp, blob + "\n", { mode: 0o644 });
renameSync(tmp, SEALED_PATH);
console.log(`[seal] OK: wrote ${SEALED_PATH} (${blob.length} bytes) key_sha12=${fp(providerKey)}`);
console.log("[seal] The blob is ciphertext — safe to commit. Never commit the plaintext key or /etc/.z-ai-config.");
