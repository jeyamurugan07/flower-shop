import { ShopError } from "../errors";

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
    this.name = "ApiError";
  }
}
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
export function ok(data: unknown, status = 200, extra?: HeadersInit) {
  const h = new Headers(headers);
  if (extra) new Headers(extra).forEach((v, k) => h.set(k, v));
  return Response.json({ ok: true, data }, { status, headers: h });
}

export function errorResponse(error: unknown): Response {
  let status = 500, code = "INTERNAL_ERROR", message = "Unexpected server error.";
  if (error instanceof ApiError) {
    ({ status, code, message } = error);
  } else if (error instanceof ShopError) {
    code = error.code;
    message = error.message;
    status = code === "INVALID_REQUEST" || code === "INVALID_TOTAL" ? 400
      : code === "ORDER_NOT_FOUND" ? 404 : 409;
  } else if (typeof error === "object" && error !== null && "code" in error) {
    const pgCode = String(error.code);
    if (["23505", "23503", "23514", "23P01", "22003", "22007", "22008", "22P02"].includes(pgCode)) {
      status = 409; code = "DATA_CONFLICT"; message = "Requested operation conflicts with existing data or business rules.";
    } else if (["40001", "40P01", "55P03", "57014", "53300", "57P01", "08006", "ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "UNSAFE_DB_ROLE", "MISSING_DATABASE_URL", "INVALID_DATABASE_URL", "SCHEMA_MISSING", "42501", "42P01", "28P01"].includes(pgCode)) {
      status = 503; code = "DATABASE_UNAVAILABLE"; message = "Database temporarily unavailable. Retry using the same idempotency key.";
    } else {
      console.error("Flower Shop API error:", /^[A-Z0-9_]+$/.test(pgCode) ? pgCode : "UNKNOWN");
    }
  } else {
    console.error("Flower Shop API internal error");
  }
  return Response.json({ ok: false, error: { code, message } }, { status, headers });
}

export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try { return await fn(); } catch (error) { return errorResponse(error); }
}

export function appOrigin(): URL {
  let url: URL;
  try { url = new URL(process.env.APP_URL || "http://localhost:3000"); }
  catch { throw new ApiError(503, "CONFIGURATION", "Configure a valid APP_URL."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new ApiError(503, "CONFIGURATION", "APP_URL must be an HTTP(S) origin.");
  }
  return url;
}

/** All browser mutations, including login, require same origin. Non-browser
 * JSON requests without Origin are allowed (for local API testing). */
export function requireSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((origin && origin !== appOrigin().origin) || site === "cross-site") {
    throw new ApiError(403, "ORIGIN_REJECTED", "Cross-origin mutations are not permitted.");
  }
}

/** Limit bytes before JSON parsing (raw text retained for webhook authentication). */
export async function readBody(request: Request, maxBytes = 65_536): Promise<string> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "JSON_REQUIRED", "Content-Type must be application/json.");
  }
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    throw new ApiError(413, "BODY_TOO_LARGE", "Request body too large.");
  }
  if (!request.body) throw new ApiError(400, "INVALID_JSON", "JSON body is required.");
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new ApiError(413, "BODY_TOO_LARGE", "Request body too large.");
      }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(parts)); }
  catch { throw new ApiError(400, "INVALID_JSON", "Expected UTF-8 JSON."); }
}

export function parseJson(raw: string): unknown {
  try { return JSON.parse(raw); }
  catch { throw new ApiError(400, "INVALID_JSON", "Malformed JSON body."); }
}
export async function json(request: Request, maxBytes?: number): Promise<unknown> {
  requireSameOrigin(request);
  return parseJson(await readBody(request, maxBytes));
}

/** Bounded process-local limiter, intended for local development only. */
const buckets = new Map<string, { count: number; until: number }>();
export function rateLimit(key: string, maximum: number, windowMs: number, now = Date.now()) {
  for (const [k, v] of buckets) if (v.until <= now) buckets.delete(k);
  const existing = buckets.get(key);
  if (existing && existing.count >= maximum) throw new ApiError(429, "RATE_LIMITED", "Too many requests. Try again shortly.");
  if (!existing && buckets.size >= 2000) throw new ApiError(429, "RATE_LIMITED", "Too many requests. Try again shortly.");
  if (existing) existing.count++;
  else buckets.set(key, { count: 1, until: now + windowMs });
}

export function secret(name: "SESSION_SECRET" | "PAYMENT_WEBHOOK_SECRET"): Buffer {
  const value = process.env[name];
  if (!value || !/^[a-fA-F0-9]{64}$/.test(value) || /^([a-fA-F0-9])\1{63}$/.test(value)) {
    throw new ApiError(503, "CONFIGURATION", "Configure independent random 32-byte hex session and webhook secrets.");
  }
  const other = process.env[name === "SESSION_SECRET" ? "PAYMENT_WEBHOOK_SECRET" : "SESSION_SECRET"];
  if (other && other.toLowerCase() === value.toLowerCase()) throw new ApiError(503, "CONFIGURATION", "Session and webhook secrets must differ.");
  return Buffer.from(value, "hex");
}
