import {
  getGenerationJob,
  toPublicGenerationJob,
} from "@/lib/duty-rosters/generation-jobs";
import { requirePortalPermission } from "@/lib/auth/guard";
import {
  hasPortalPermission,
  portalPermissions,
} from "@/lib/auth/permissions";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.generate,
  );
  if (access instanceof Response) return access;

  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return Response.json({ error: "Identificador de tarefa inválido." }, { status: 400 });
  }
  const job = getGenerationJob(id);
  if (!job) {
    return Response.json(
      { error: "Tarefa não encontrada ou expirada neste processo local." },
      { status: 404 },
    );
  }
  if (
    !hasPortalPermission(access.role, portalPermissions.dutyRoster.manageAll) &&
    job.createdBy !== access.id
  ) {
    return Response.json(
      { error: "Sua conta só pode consultar a própria geração." },
      { status: 403 },
    );
  }
  return Response.json({ data: toPublicGenerationJob(job) });
}
