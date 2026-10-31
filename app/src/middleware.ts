import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { SESSION_COOKIE, userForToken } from "@/lib/auth";

/**
 * Access order: sign up / sign in → identity KYC → everything else.
 * Runs on the Node.js runtime so it can check the session and KYC status in SQLite.
 */
const PUBLIC_PAGES = new Set(["/", "/signin", "/signup"]);

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const isApi = pathname.startsWith("/api/");
  if (pathname.startsWith("/api/auth/")) return NextResponse.next();

  const user = userForToken(getDb(), req.cookies.get(SESSION_COOKIE)?.value);
  const deny = (status: number, code: string, message: string) => NextResponse.json({ ok: false, error: { code, message } }, { status });
  const go = (to: string) => NextResponse.redirect(new URL(to, req.url));

  if (!user) {
    if (PUBLIC_PAGES.has(pathname)) return NextResponse.next();
    if (isApi) return deny(401, "SIGN_IN_REQUIRED", "Please sign in");
    return go(`/signin?next=${encodeURIComponent(pathname + search)}`);
  }
  const verified = user.kycStatus === "VERIFIED";
  if (pathname === "/signin" || pathname === "/signup") return go(verified ? "/dashboard" : "/kyc");
  if (!verified && pathname !== "/" && pathname !== "/kyc" && !pathname.startsWith("/api/kyc/")) {
    if (isApi) return deny(403, "KYC_REQUIRED", "Verify your identity first");
    return go("/kyc");
  }
  return NextResponse.next();
}

export const config = {
  runtime: "nodejs",
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
