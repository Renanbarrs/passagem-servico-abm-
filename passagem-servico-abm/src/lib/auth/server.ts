import "server-only";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { hasPortalPermission, type PortalPermission } from "@/lib/auth/permissions";
import { getPortalSession, isLocalPortalRequest } from "@/lib/auth/guard";

export async function requirePortalPagePermission(
  permission?: PortalPermission,
) {
  const requestHeaders = await headers();
  if (!isLocalPortalRequest(requestHeaders)) notFound();

  const session = await getPortalSession(requestHeaders);
  if (!session) redirect("/login");
  if (
    permission &&
    !hasPortalPermission(session.user.role, permission)
  ) {
    redirect("/acesso-negado");
  }
  return session;
}
