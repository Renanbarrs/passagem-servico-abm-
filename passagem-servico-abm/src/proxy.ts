import { NextRequest, NextResponse } from "next/server";
import { getAuth } from "@/lib/auth";
import { isLocalPortalRequest } from "@/lib/auth/guard";

export async function proxy(request: NextRequest) {
  if (!isLocalPortalRequest(request.headers)) {
    return NextResponse.json(
      { error: "Portal disponível somente no desenvolvimento local." },
      { status: 404 },
    );
  }

  const session = await getAuth().api.getSession({
    headers: request.headers,
  });
  const isLoginPage = request.nextUrl.pathname === "/login";

  if (!session && !isLoginPage) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (session && isLoginPage) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.).*)"],
};
