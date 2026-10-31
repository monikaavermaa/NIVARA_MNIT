import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ ok: true, data }, { status });
}

export function fail(e: unknown) {
  if (e instanceof ApiError) return NextResponse.json({ ok: false, error: { code: e.code, message: e.message, details: e.details } }, { status: e.status });
  // Lead with the first field's own message (e.g. "Enter a valid email") so forms can show it directly.
  if (e instanceof ZodError) return NextResponse.json({ ok: false, error: { code: "VALIDATION", message: e.issues[0]?.message ?? "Invalid input", details: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })) } }, { status: 400 });
  console.error(e);
  return NextResponse.json({ ok: false, error: { code: "INTERNAL", message: (e as Error)?.message ?? "Unexpected error" } }, { status: 500 });
}

export async function body<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError(400, "BAD_JSON", "Request body must be JSON");
  }
  return schema.parse(raw);
}

/** Like body(), but server-trusted fields (e.g. the signed-in user's walletId) override whatever the client sent. */
export async function bodyWith<T>(req: Request, schema: ZodType<T>, trusted: Record<string, unknown>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError(400, "BAD_JSON", "Request body must be JSON");
  }
  return schema.parse({ ...(raw as object), ...trusted });
}

export function handler<A extends unknown[]>(fn: (...args: A) => Promise<Response> | Response) {
  return async (...args: A) => {
    try {
      return await fn(...args);
    } catch (e) {
      return fail(e);
    }
  };
}

export const ADMIN_DEFAULT = "nivara-admin";
export function adminPassphrase(): string {
  return process.env.ADMIN_PASSPHRASE || ADMIN_DEFAULT;
}
export function requireAdmin(req: Request, passphrase?: string) {
  const supplied = passphrase ?? req.headers.get("x-admin-passphrase") ?? "";
  if (supplied !== adminPassphrase()) throw new ApiError(403, "ADMIN_REQUIRED", "This action needs the admin passphrase (authorised admin approval).");
}

const buckets = new Map<string, { count: number; reset: number }>();
export function rateLimit(req: Request, key: string, max: number, windowMs: number) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const k = `${key}:${ip}`;
  const now = Date.now();
  const b = buckets.get(k);
  if (!b || b.reset < now) {
    buckets.set(k, { count: 1, reset: now + windowMs });
    return;
  }
  if (++b.count > max) throw new ApiError(429, "RATE_LIMITED", `Too many requests; try again in ${Math.ceil((b.reset - now) / 1000)} s`);
}

/** Strip control characters and trim; keeps user text inert when rendered. */
export function clean(s: string, max = 2000): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}
