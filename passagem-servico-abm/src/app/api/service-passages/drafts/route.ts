import {
  hasPortalPermission,
  portalPermissions,
} from "@/lib/auth/permissions";
import { requirePortalPermission } from "@/lib/auth/guard";
import {
  createServicePassageDraft,
  listServicePassageDrafts,
} from "@/lib/passage/drafts";
import { passageDraftErrorResponse } from "@/lib/passage/draft-api";
import { readJson } from "@/lib/personnel/api";
import { InputValidationError, isUuid } from "@/lib/personnel/validation";

export async function GET(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.servicePassage.readAll,
  );
  if (access instanceof Response) return access;

  try {
    const canEditAll = hasPortalPermission(
      access.role,
      portalPermissions.servicePassage.updateAll,
    );
    return Response.json({
      data: await listServicePassageDrafts(access.id, true, canEditAll),
    });
  } catch (error) {
    return passageDraftErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.servicePassage.create,
  );
  if (access instanceof Response) return access;

  try {
    const body = await readJson(request);
    if (!isCreateDraftRequest(body)) {
      throw new InputValidationError(
        "Informe uma chave idempotente válida e os dados estruturados do rascunho.",
      );
    }
    const result = await createServicePassageDraft({
      actorId: access.id,
      idempotencyKey: body.idempotencyKey,
      data: body.data,
    });
    return Response.json(
      { data: result.draft, created: result.created, replayed: result.replayed },
      { status: result.created ? 201 : 200 },
    );
  } catch (error) {
    return passageDraftErrorResponse(error);
  }
}

function isCreateDraftRequest(value: unknown): value is {
  idempotencyKey: string;
  data: unknown;
} {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value).sort();
  return (
    keys.join(",") === "data,idempotencyKey" &&
    typeof value.idempotencyKey === "string" &&
    isUuid(value.idempotencyKey) &&
    isRecord(value.data)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
