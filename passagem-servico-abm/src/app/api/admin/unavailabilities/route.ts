import {
  apiErrorResponse,
  readJson,
} from "@/lib/personnel/api";
import {
  createUnavailability,
  listUnavailabilities,
} from "@/lib/personnel/repository";
import { parseUnavailabilityInput } from "@/lib/personnel/validation";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

export async function GET(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.personnel.read,
  );
  if (access instanceof Response) return access;

  try {
    return Response.json({ data: await listUnavailabilities() });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.personnel.manage,
  );
  if (access instanceof Response) return access;

  try {
    const input = parseUnavailabilityInput(await readJson(request));
    return Response.json(
      { data: await createUnavailability(input, access) },
      { status: 201 },
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
}
