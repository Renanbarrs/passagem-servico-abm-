import { hasPortalPermission, portalPermissions } from "@/lib/auth/permissions";
import { requirePortalPermission } from "@/lib/auth/guard";
import {
  listFinalizedServicePassages,
  listServicePassageDrafts,
} from "@/lib/passage/drafts";
import { passageDraftErrorResponse } from "@/lib/passage/draft-api";

export async function GET(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.servicePassage.readAll,
  );
  if (access instanceof Response) return access;

  const canEditAll = hasPortalPermission(
    access.role,
    portalPermissions.servicePassage.updateAll,
  );

  try {
    const [drafts, finalized] = await Promise.all([
      listServicePassageDrafts(access.id, true, canEditAll),
      listFinalizedServicePassages(access.id, true),
    ]);
    return Response.json({ data: { drafts, finalized } });
  } catch (error) {
    return passageDraftErrorResponse(error);
  }
}
