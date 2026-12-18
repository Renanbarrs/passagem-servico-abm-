import { hasPortalPermission, portalPermissions } from "@/lib/auth/permissions";
import { requirePortalPermission } from "@/lib/auth/guard";
import {
  getServicePassageDraft,
  ServicePassageDraftForbiddenError,
  ServicePassageDraftFinalizedError,
  ServicePassageDraftNotFoundError,
  ServicePassageDraftVersionConflictError,
  updateServicePassageDraft,
} from "@/lib/passage/drafts";
import { passageDraftErrorResponse } from "@/lib/passage/draft-api";
import { apiErrorResponse, readJson } from "@/lib/personnel/api";
import { InputValidationError, isUuid } from "@/lib/personnel/validation";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.servicePassage.readAll,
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
    const canEditAll = hasPortalPermission(
      access.role,
      portalPermissions.servicePassage.updateAll,
    );
    return Response.json({
      data: await getServicePassageDraft(id, access.id, true, canEditAll),
    });
  } catch (error) {
    if (
      error instanceof ServicePassageDraftForbiddenError ||
      error instanceof ServicePassageDraftNotFoundError
    ) {
      return passageDraftErrorResponse(error);
    }
    return apiErrorResponse(error);
  }
}

export async function PUT(request: Request, context: RouteContext) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.servicePassage.updateOwn,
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
    const body = await readJson(request);
    if (!isUpdateDraftRequest(body)) {
      throw new InputValidationError(
        "Informe a versão esperada e os dados estruturados do rascunho.",
      );
    }
    const result = await updateServicePassageDraft({
      id,
      actorId: access.id,
      canEditAll: hasPortalPermission(
        access.role,
        portalPermissions.servicePassage.updateAll,
      ),
      expectedVersion: body.expectedVersion,
      data: body.data,
    });
    return Response.json({ data: result.draft, replayed: result.replayed });
  } catch (error) {
    if (
      error instanceof ServicePassageDraftForbiddenError ||
      error instanceof ServicePassageDraftNotFoundError ||
      error instanceof ServicePassageDraftFinalizedError ||
      error instanceof ServicePassageDraftVersionConflictError
    ) {
      return passageDraftErrorResponse(error);
    }
    return apiErrorResponse(error);
  }
}

function isUpdateDraftRequest(value: unknown): value is {
  expectedVersion: number;
  data: unknown;
} {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value).sort();
  return (
    keys.join(",") === "data,expectedVersion" &&
    Number.isInteger(value.expectedVersion) &&
    Number(value.expectedVersion) >= 1 &&
    isRecord(value.data)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
