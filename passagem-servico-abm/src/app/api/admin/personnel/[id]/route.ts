import {
  apiErrorResponse,
  readJson,
} from "@/lib/personnel/api";
import { getPersonnel, savePersonnel } from "@/lib/personnel/repository";
import { isUuid, parsePersonnelInput } from "@/lib/personnel/validation";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.personnel.read,
  );
  if (access instanceof Response) return access;

  try {
    const { id } = await context.params;
    if (!isUuid(id)) return Response.json({ error: "UUID inválido." }, { status: 400 });
    return Response.json({ data: await getPersonnel(id) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.personnel.manage,
  );
  if (access instanceof Response) return access;

  try {
    const { id } = await context.params;
    if (!isUuid(id)) return Response.json({ error: "UUID inválido." }, { status: 400 });
    const input = parsePersonnelInput(await readJson(request));
    return Response.json({ data: await savePersonnel(input, access, id) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
