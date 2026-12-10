import { listAccountPersonnelOptions } from "@/lib/auth/accounts";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

export async function GET(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.accounts.manage,
  );
  if (access instanceof Response) return access;

  try {
    return Response.json({ data: await listAccountPersonnelOptions() });
  } catch (error) {
    console.error(
      "Falha ao carregar militares fictícios para associação de conta:",
      error instanceof Error ? error.name : "erro não identificado",
    );
    return Response.json(
      { error: "Não foi possível consultar os militares fictícios locais." },
      { status: 503 },
    );
  }
}
