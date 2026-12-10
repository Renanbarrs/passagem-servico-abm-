import {
  DatabaseConfigurationError,
} from "@/lib/personnel/database";
import {
  DatabaseUnavailableError,
  DuplicateFunctionalIdError,
  DuplicateUnavailabilityError,
  EligibilityScheduleConflictError,
  PersonnelNotFoundError,
} from "@/lib/personnel/repository";
import { InputValidationError } from "@/lib/personnel/validation";

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new InputValidationError("O corpo da solicitação não contém JSON válido.");
  }
}

export function apiErrorResponse(error: unknown) {
  if (error instanceof InputValidationError) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof PersonnelNotFoundError) {
    return Response.json({ error: error.message }, { status: 404 });
  }
  if (
    error instanceof DuplicateFunctionalIdError ||
    error instanceof DuplicateUnavailabilityError ||
    error instanceof EligibilityScheduleConflictError
  ) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  if (error instanceof DatabaseUnavailableError) {
    return Response.json({ error: error.message }, { status: 503 });
  }
  if (error instanceof DatabaseConfigurationError) {
    return Response.json({ error: error.message }, { status: 503 });
  }

  console.error("Falha na API administrativa de militares:", error);
  return Response.json(
    { error: "Não foi possível concluir a operação administrativa." },
    { status: 500 },
  );
}
