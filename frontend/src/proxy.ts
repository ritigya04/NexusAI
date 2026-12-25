import { NextResponse, type NextRequest } from "next/server";

// Route protection for the app shell. This only checks that a session cookie exists, to avoid flashing
// protected pages to signed-out visitors. Real authentication and authorization happen in the backend on
// every API call; a forged cookie gets nothing but 401 responses.
const SESSION_COOKIE = "nexus_session";
const AUTH_PAGES = ["/login", "/register", "/forgot-password"];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = request.cookies.has(SESSION_COOKIE);
  if (AUTH_PAGES.includes(pathname)) {
    return hasSession ? NextResponse.redirect(new URL("/dashboard", request.url)) : NextResponse.next();
  }
  if (!hasSession) {
    const url = new URL("/login", request.url);
    url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*", "/assistant/:path*", "/knowledge/:path*", "/incidents/:path*", "/github/:path*",
    "/agents/:path*", "/evaluation/:path*", "/settings/:path*", "/owner/:path*", "/login", "/register",
    "/forgot-password",
  ],
};
