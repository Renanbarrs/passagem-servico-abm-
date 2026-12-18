import "server-only";

import { getAuth } from "@/lib/auth";
import { getPortalTrustedOrigins } from "@/lib/auth/config";
import {
  hasPortalPermission,
  isPortalRole,
  type PortalPermission,
} from "@/lib/auth/permissions";
import { isLocalDevelopmentAdminEnabled } from "@/lib/personnel/admin-access";

export async function getPortalSession(requestHeaders: Headers) {
  if (!isLocalPortalRequest(requestHeaders)) return null;
  return getAuth().api.getSession({ headers: requestHeaders });
}

export async function requirePortalPermission(
  request: Request,
  permission: PortalPermission,
) {
  if (!isLocalPortalRequest(request.headers)) {
    return Response.json(
      { error: "Autenticação disponível somente no desenvolvimento local." },
      { status: 404 },
    );
  }

  let session;
  try {
    session = await getAuth().api.getSession({ headers: request.headers });
  } catch (error) {
    console.error("Falha ao validar a sessão do Portal ABM:", error);
    return Response.json(
      { error: "Não foi possível validar a sessão no banco local." },
      { status: 503 },
    );
  }

  if (!session) {
    return Response.json(
      { error: "Entre no Portal para executar esta operação." },
      { status: 401 },
    );
  }

  if (
    !isPortalRole(session.user.role) ||
    !hasPortalPermission(session.user.role, permission)
  ) {
    return Response.json(
      { error: "Sua conta não tem permissão para esta operação." },
      { status: 403 },
    );
  }

  if (isMutation(request.method) && !hasTrustedRequestOrigin(request)) {
    return Response.json(
      { error: "Origem da solicitação não autorizada." },
      { status: 403 },
    );
  }

  return {
    id: session.user.id,
    name: session.user.name,
    email: session.user.email,
    role: session.user.role,
  };
}

export function isLocalPortalRequest(requestHeaders: Headers) {
  return isLocalDevelopmentAdminEnabled(
    process.env.NODE_ENV,
    process.env.ABM_DEV_ADMIN_ENABLED,
    requestHeaders.get("host"),
  );
}

function isMutation(method: string) {
  return !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}

function hasTrustedRequestOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return (
    origin !== null &&
    getPortalTrustedOrigins().includes(origin) &&
    (fetchSite === null || fetchSite === "same-origin")
  );
}
