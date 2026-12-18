import { requirePortalPermission } from "@/lib/auth/guard";
import {
  hasPortalPermission,
  portalPermissions,
} from "@/lib/auth/permissions";
import {
  finalizeServicePassageDraft,
  ServicePassageDraftFinalizationConflictError,
  ServicePassageDraftFinalizedError,
  ServicePassageDraftForbiddenError,
  ServicePassageDraftNotFoundError,
  ServicePassageDraftVersionConflictError,
} from "@/lib/passage/drafts";
import { passageDraftErrorResponse } from "@/lib/passage/draft-api";
import { apiErrorResponse, readJson } from "@/lib/personnel/api";
import { InputValidationError, isUuid } from "@/lib/personnel/validation";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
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
    if (!isFinalizeDraftRequest(body)) {
      throw new InputValidationError(
        "Informe a versão esperada do rascunho antes de finalizar.",
      );
    }

    const result = await finalizeServicePassageDraft({
      id,
      actorId: access.id,
      canEditAll: hasPortalPermission(
        access.role,
        portalPermissions.servicePassage.updateAll,
      ),
      expectedVersion: body.expectedVersion,
    });
    return Response.json({
      data: result.draft,
      replayed: result.replayed,
    });
  } catch (error) {
    if (
      error instanceof ServicePassageDraftFinalizationConflictError ||
      error instanceof ServicePassageDraftFinalizedError ||
      error instanceof ServicePassageDraftForbiddenError ||
      error instanceof ServicePassageDraftNotFoundError ||
      error instanceof ServicePassageDraftVersionConflictError
    ) {
      return passageDraftErrorResponse(error);
    }
    return apiErrorResponse(error);
  }
}

function isFinalizeDraftRequest(
  value: unknown,
): value is { expectedVersion: number } {
  if (!isRecord(value)) return false;
  return (
    Object.keys(value).join(",") === "expectedVersion" &&
    Number.isSafeInteger(value.expectedVersion) &&
    Number(value.expectedVersion) >= 1
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
