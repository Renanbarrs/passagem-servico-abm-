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
    portalPermissions.servicePassage.readOwn,
  );
  if (access instanceof Response) return access;

  const canReadAll = hasPortalPermission(
    access.role,
    portalPermissions.servicePassage.readAll,
  );

  try {
    const [drafts, finalized] = await Promise.all([
      listServicePassageDrafts(access.id, canReadAll),
      listFinalizedServicePassages(access.id, canReadAll),
    ]);
    return Response.json({ data: { drafts, finalized } });
  } catch (error) {
    return passageDraftErrorResponse(error);
  }
}
