import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UPSTREAM = "http://localhost:3040";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Api-Key, X-Request-Id",
  "Access-Control-Expose-Headers": "Content-Type, X-Request-Id",
  "Access-Control-Max-Age": "86400",
};

const STREAM_HEADERS: Record<string, string> = {
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};

function openAIErrorBody(status: number, message: string, code?: string) {
  return JSON.stringify({
    error: {
      message,
      type: status === 502 ? "api_error" : "invalid_request_error",
      param: null,
      code: code ?? null,
    },
  });
}

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const { path } = await ctx.params;
  const url = new URL(req.url);
  const target = `${UPSTREAM}/${(path ?? []).join("/")}${url.search}`;

  // Preserve auth + content-type headers toward the mini-service.
  const headers = new Headers();
  for (const name of ["authorization", "x-api-key", "content-type", "accept", "x-request-id"]) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  let body: ArrayBuffer | undefined;
  if (hasBody) {
    body = await req.arrayBuffer(); // chat payloads are small JSON docs; response SSE still streams
  }

  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody && body && body.byteLength > 0 ? body : undefined,
      // Propagate client aborts: if the caller disconnects, abort the upstream request.
      signal: req.signal,
      cache: "no-store",
    });

    const contentType = upstream.headers.get("content-type") ?? "application/json; charset=utf-8";
    const responseHeaders: Record<string, string> = {
      "Content-Type": contentType,
      ...CORS_HEADERS,
      ...STREAM_HEADERS,
    };

    // Stream the body through untouched (SSE-safe).
    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch {
    // Aborts land here too — the client is gone, but answer in OpenAI error format anyway.
    const aborted = req.signal.aborted;
    return new Response(
      openAIErrorBody(
        502,
        aborted
          ? "Client aborted the request."
          : `Provider service unreachable at ${UPSTREAM}. Is the glm-provider mini-service running? Start it with: cd mini-services/glm-provider && (bun run dev > provider.log 2>&1 &).`,
        "provider_unreachable"
      ),
      { status: 502, headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS } }
    );
  }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return proxy(req, ctx);
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return proxy(req, ctx);
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
