/**
 * Next.js middleware — route-level auth guard.
 *
 * Checks for the lightweight `logged_in` cookie that the backend sets
 * alongside the httpOnly refresh_token cookie on every auth action.
 * Unauthenticated users are redirected to /login.
 *
 * The actual token validity is enforced on the backend; this cookie is only
 * a UI convenience to avoid showing the dashboard to logged-out users.
 *
 * DEV-ONLY BYPASS: when `NEXT_PUBLIC_AUTH_BYPASS_DEV=true` is set AND the
 * build is in development mode, the middleware skips the auth redirect.
 * This is for local UI development + automated browser testing only —
 * the dual gate (env var + NODE_ENV) prevents accidental production bypass.
 */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/** Paths that do NOT require authentication. */
const PUBLIC_PATHS = ["/login"];

/**
 * Dev-only auth bypass. Both conditions must hold:
 *   1. NEXT_PUBLIC_AUTH_BYPASS_DEV === "true" in .env.local
 *   2. NODE_ENV === "development" (set automatically by `next dev`)
 *
 * Production builds (`next build && next start`, Cloud Run, etc.) have
 * NODE_ENV=production so the bypass is structurally unreachable there
 * even if the env var leaks. The flag is .env.local only — never
 * committed, never deployed.
 */
const AUTH_BYPASS_ACTIVE =
  process.env.NEXT_PUBLIC_AUTH_BYPASS_DEV === "true" &&
  process.env.NODE_ENV === "development";

export function middleware(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;

  // Never gate Next.js internals (HMR, chunks, etc.)
  if (pathname.startsWith("/_next")) {
    return NextResponse.next();
  }

  // Always allow public paths through.
  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) {
    return NextResponse.next();
  }

  // Dev bypass — local UI development + Playwright automation only.
  if (AUTH_BYPASS_ACTIVE) {
    return NextResponse.next();
  }

  // Check for the session indicator cookie (non-httpOnly, set by the backend).
  const loggedIn = request.cookies.get("logged_in")?.value;
  if (loggedIn !== "true") {
    const loginUrl = new URL("/login", request.url);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match every path EXCEPT:
     * - _next/static  (static files)
     * - _next/image   (image optimisation)
     * - favicon.ico
     * - /public       (public assets)
     * - /auth/*       (proxied to backend — must NOT be gated by middleware)
     * - /api/*        (proxied to backend — must NOT be gated by middleware)
     */
    "/((?!_next|favicon.ico|public|auth|api).*)",
  ],
};

