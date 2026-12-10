import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";
import { isLocalPortalRequest } from "@/lib/auth/guard";

async function handleAuthRequest(request: Request, method: "GET" | "POST") {
  if (!isLocalPortalRequest(request.headers)) {
    return Response.json(
      { error: "Autenticação disponível somente no desenvolvimento local." },
      { status: 404 },
    );
  }

  if (new URL(request.url).pathname.startsWith("/api/auth/admin/")) {
    return Response.json({ error: "Rota não encontrada." }, { status: 404 });
  }

  const handlers = toNextJsHandler(getAuth());
  const headers = new Headers(request.headers);
  headers.set("x-abm-client-ip", "127.0.0.1");
  const body = method === "GET" ? undefined : request.body;
  return handlers[method](
    new Request(request.url, {
      method,
      headers,
      body,
      ...(body ? { duplex: "half" } : {}),
    }),
  );
}

export async function GET(request: Request) {
  return handleAuthRequest(request, "GET");
}

export async function POST(request: Request) {
  return handleAuthRequest(request, "POST");
}
