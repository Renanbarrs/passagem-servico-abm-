import {
  apiErrorResponse,
  readJson,
} from "@/lib/personnel/api";
import {
  getSavedGeneration,
  SavedGenerationForbiddenError,
  SavedGenerationIdempotencyConflictError,
  SavedGenerationNotFoundError,
  SavedGenerationTransitionError,
  SavedGenerationVersionConflictError,
  transitionSavedGeneration,
} from "@/lib/duty-rosters/saved-generations";
import {
  InputValidationError,
  isUuid,
} from "@/lib/personnel/validation";
import { requirePortalPermission } from "@/lib/auth/guard";
import {
  hasPortalPermission,
  portalPermissions,
} from "@/lib/auth/permissions";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.read,
  );
  if (access instanceof Response) return access;

  const { id } = await context.params;
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      id,
    )
  ) {
    return Response.json(
      { error: "Identificador de rascunho inválido." },
      { status: 400 },
    );
  }

  try {
    const canManageAll = hasPortalPermission(
      access.role,
      portalPermissions.dutyRoster.manageAll,
    );
    return Response.json({
      data: await getSavedGeneration(id, access.id, canManageAll),
    });
  } catch (error) {
    if (error instanceof SavedGenerationNotFoundError) {
      return Response.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof SavedGenerationForbiddenError) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.review,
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
    if (!isTransitionRequest(body)) {
      throw new InputValidationError(
        "Informe estado, versão esperada e chave idempotente válidos.",
      );
    }
    if (body.toStatus === "archived") {
      const archiveAccess = await requirePortalPermission(
        request,
        portalPermissions.dutyRoster.archive,
      );
      if (archiveAccess instanceof Response) return archiveAccess;
    }
    const result = await transitionSavedGeneration({
      id,
      canManageAll: hasPortalPermission(
        access.role,
        portalPermissions.dutyRoster.manageAll,
      ),
      toStatus: body.toStatus,
      expectedVersion: body.expectedVersion,
      idempotencyKey: body.idempotencyKey,
      observation:
        typeof body.observation === "string" && body.observation.trim()
          ? body.observation.trim()
          : null,
      actorId: access.id,
      actorLabel: `${access.name} (${access.email})`,
    });
    return Response.json({ data: result });
  } catch (error) {
    if (error instanceof SavedGenerationNotFoundError) {
      return Response.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof SavedGenerationForbiddenError) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    if (
      error instanceof SavedGenerationTransitionError ||
      error instanceof SavedGenerationVersionConflictError ||
      error instanceof SavedGenerationIdempotencyConflictError
    ) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    return apiErrorResponse(error);
  }
}

function isTransitionRequest(value: unknown): value is {
  toStatus: "draft" | "in_review" | "awaiting_approval" | "archived";
  expectedVersion: number;
  idempotencyKey: string;
  observation?: string | null;
} {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value).sort();
  const validKeys =
    keys.join(",") === "expectedVersion,idempotencyKey,toStatus" ||
    keys.join(",") ===
      "expectedVersion,idempotencyKey,observation,toStatus";
  return (
    validKeys &&
    Number.isInteger(value.expectedVersion) &&
    Number(value.expectedVersion) >= 1 &&
    typeof value.idempotencyKey === "string" &&
    isUuid(value.idempotencyKey) &&
    (value.toStatus === "draft" ||
      value.toStatus === "in_review" ||
      value.toStatus === "awaiting_approval" ||
      value.toStatus === "archived") &&
    (value.observation === undefined ||
      value.observation === null ||
      (typeof value.observation === "string" &&
        value.observation.length <= 1000))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
