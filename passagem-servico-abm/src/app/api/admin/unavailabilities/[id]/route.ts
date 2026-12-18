import {
  apiErrorResponse,
  readJson,
} from "@/lib/personnel/api";
import { updateUnavailability } from "@/lib/personnel/repository";
import {
  isUuid,
  parseUnavailabilityInput,
} from "@/lib/personnel/validation";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.personnel.manage,
  );
  if (access instanceof Response) return access;

  try {
    const { id } = await context.params;
    if (!isUuid(id)) return Response.json({ error: "UUID inválido." }, { status: 400 });
    const body = await readJson(request);
    const input =
      typeof body === "object" &&
      body !== null &&
      "cancel" in body &&
      body.cancel === true
        ? { cancel: true as const }
        : parseUnavailabilityInput(body);
    return Response.json({
      data: await updateUnavailability(id, input, access),
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
