import {
  apiErrorResponse,
} from "@/lib/personnel/api";
import {
  listSavedGenerationEvents,
  SavedGenerationNotFoundError,
} from "@/lib/duty-rosters/saved-generations";
import { isUuid } from "@/lib/personnel/validation";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.audit,
  );
  if (access instanceof Response) return access;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return Response.json(
      { error: "Identificador de rascunho inválido." },
      { status: 400 },
    );
  }

  try {
    return Response.json({ data: await listSavedGenerationEvents(id) });
  } catch (error) {
    if (error instanceof SavedGenerationNotFoundError) {
      return Response.json({ error: error.message }, { status: 404 });
    }
    return apiErrorResponse(error);
  }
}
