import { apiErrorResponse } from "@/lib/personnel/api";
import {
  ServicePassageDraftForbiddenError,
  ServicePassageDraftFinalizationConflictError,
  ServicePassageDraftFinalizedError,
  ServicePassageDraftIdempotencyConflictError,
  ServicePassageDraftNotFoundError,
  ServicePassageDraftVersionConflictError,
} from "@/lib/passage/drafts";

export function passageDraftErrorResponse(error: unknown) {
  if (error instanceof ServicePassageDraftNotFoundError) {
    return Response.json({ error: error.message }, { status: 404 });
  }
  if (error instanceof ServicePassageDraftForbiddenError) {
    return Response.json({ error: error.message }, { status: 403 });
  }
  if (
    error instanceof ServicePassageDraftVersionConflictError ||
    error instanceof ServicePassageDraftFinalizedError ||
    error instanceof ServicePassageDraftFinalizationConflictError ||
    error instanceof ServicePassageDraftIdempotencyConflictError
  ) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  return apiErrorResponse(error);
}
