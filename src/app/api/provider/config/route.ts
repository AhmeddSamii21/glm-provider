import { readFile } from "fs/promises";
import { createHash, timingSafeEqual } from "node:crypto";
import path from "path";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MODEL_ID = "glm-5.3-flash";
const ENV_PATH = path.join(process.cwd(), "mini-services", "glm-provider", ".env");

function parseEnvValue(envContent: string, key: string): string | null {
  try {
    for (const line of envContent.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const k = trimmed.slice(0, eq).trim();
      if (k !== key) continue;
      let v = trimmed.slice(eq + 1).trim();
      if (
        (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
        (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
      ) {
        v = v.slice(1, -1);
      }
      return v || null;
    }
  } catch {
    /* fall through */
  }
  return null;
}

function sha12(v: string): string {
  return createHash("sha256").update(v).digest("hex").slice(0, 12);
}

function constantTimeEqual(a: string, b: string): boolean {
  try {
    const ab = Buffer.from(createHash("sha256").update(a).digest());
    const bb = Buffer.from(createHash("sha256").update(b).digest());
    return timingSafeEqual(ab, bb);
  } catch {
    return false;
  }
}

/**
 * Extracts the client-presented key from Authorization: Bearer <key> or X-Api-Key.
 * Presence of a VALID key proves possession -> response may include the full key.
 */
function extractClientKey(req: Request): string {
  const auth = req.headers.get("authorization") || "";
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  const xkey = req.headers.get("x-api-key");
  if (xkey) return xkey.trim();
  return "";
}

function maskKey(key: string): string {
  if (key.length <= 8) return "•".repeat(12);
  return `${key.slice(0, 3)}${"•".repeat(10)}${key.slice(-4)}`;
}

/**
 * GET /api/provider/config
 *
 * Security: the FULL API key is returned ONLY when the request itself proves
 * possession of the key (correct Authorization: Bearer / X-Api-Key header).
 * Without proof, the response carries a masked key + fingerprint only —
 * no unauthenticated full-key exposure.
 *
 * UI flow: paste the key once (Unlock) -> hook stores it in sessionStorage
 * (client-only) and sends it as Bearer on subsequent config fetches.
 */
export async function GET(req: Request) {
  let envKey: string | null = null;
  let readError: string | null = null;
  try {
    const envContent = await readFile(ENV_PATH, "utf-8");
    envKey = parseEnvValue(envContent, "PROVIDER_API_KEY");
    if (!envKey) readError = "PROVIDER_API_KEY not found in service .env";
  } catch {
    readError = "Could not read provider .env — is mini-services/glm-provider present?";
  }

  const noStore = { "Cache-Control": "no-store" } as const;

  if (!envKey) {
    return Response.json(
      { model: MODEL_ID, apiKey: null, apiKeyMasked: null, keyFingerprint: null, keyRequired: true, unlocked: false, error: readError },
      { headers: noStore, status: 200 }
    );
  }

  const presented = extractClientKey(req);
  const unlocked = Boolean(presented) && constantTimeEqual(presented, envKey);

  if (unlocked) {
    return Response.json(
      { model: MODEL_ID, apiKey: envKey, apiKeyMasked: maskKey(envKey), keyFingerprint: sha12(envKey), keyRequired: true, unlocked: true },
      { headers: noStore }
    );
  }

  return Response.json(
    {
      model: MODEL_ID,
      apiKey: null,
      apiKeyMasked: maskKey(envKey),
      keyFingerprint: sha12(envKey),
      keyRequired: true,
      unlocked: false,
      hint: "Full key requires proof of possession: send the key as 'Authorization: Bearer <key>'.",
      ...(presented ? { error: "Presented key is incorrect." } : {}),
    },
    { headers: noStore, status: 200 }
  );
}
