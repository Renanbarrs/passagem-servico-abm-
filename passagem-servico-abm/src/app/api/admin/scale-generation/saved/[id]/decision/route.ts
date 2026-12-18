import { requirePortalPermission } from "@/lib/auth/guard";
import {
  hasPortalPermission,
  portalPermissions,
} from "@/lib/auth/permissions";
import {
  decideSavedGenerationExperimentally,
  SavedGenerationDecisionConflictError,
  SavedGenerationDecisionReadinessError,
  SavedGenerationForbiddenError,
  SavedGenerationIdempotencyConflictError,
  SavedGenerationNotFoundError,
  SavedGenerationTransitionError,
  SavedGenerationVersionConflictError,
} from "@/lib/duty-rosters/saved-generations";
import { apiErrorResponse, readJson } from "@/lib/personnel/api";
import { InputValidationError, isUuid } from "@/lib/personnel/validation";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.decideExperimental,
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
    if (!isDecisionRequest(body)) {
      throw new InputValidationError(
        "Informe decisão experimental, versão, chave idempotente e justificativa de 10 a 1000 caracteres.",
      );
    }

    const result = await decideSavedGenerationExperimentally({
      id,
      canManageAll: hasPortalPermission(
        access.role,
        portalPermissions.dutyRoster.manageAll,
      ),
      decision: body.decision,
      expectedVersion: body.expectedVersion,
      idempotencyKey: body.idempotencyKey,
      justification: body.justification.trim(),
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
    if (error instanceof SavedGenerationDecisionReadinessError) {
      return Response.json(
        { error: error.message, blockers: error.blockers },
        { status: 409 },
      );
    }
    if (
      error instanceof SavedGenerationDecisionConflictError ||
      error instanceof SavedGenerationIdempotencyConflictError ||
      error instanceof SavedGenerationTransitionError ||
      error instanceof SavedGenerationVersionConflictError
    ) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    return apiErrorResponse(error);
  }
}

function isDecisionRequest(value: unknown): value is {
  decision: "approved" | "rejected";
  expectedVersion: number;
  idempotencyKey: string;
  justification: string;
} {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value).sort();
  return (
    keys.join(",") ===
      "decision,expectedVersion,idempotencyKey,justification" &&
    (value.decision === "approved" || value.decision === "rejected") &&
    Number.isInteger(value.expectedVersion) &&
    Number(value.expectedVersion) >= 1 &&
    typeof value.idempotencyKey === "string" &&
    isUuid(value.idempotencyKey) &&
    typeof value.justification === "string" &&
    value.justification.trim().length >= 10 &&
    value.justification.trim().length <= 1000
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
