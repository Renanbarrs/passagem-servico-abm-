import {
  apiErrorResponse,
  readJson,
} from "@/lib/personnel/api";
import { listPersonnel, savePersonnel } from "@/lib/personnel/repository";
import { parsePersonnelInput } from "@/lib/personnel/validation";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

export async function GET(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.personnel.read,
  );
  if (access instanceof Response) return access;

  try {
    const search = new URL(request.url).searchParams.get("search") ?? "";
    return Response.json({ data: await listPersonnel(search) });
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
    const input = parsePersonnelInput(await readJson(request));
    return Response.json(
      { data: await savePersonnel(input, access) },
      { status: 201 },
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
}
