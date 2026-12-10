import {
  unavailabilityKinds,
  type PersonnelInput,
  type UnavailabilityInput,
} from "@/lib/personnel/types";
import { isPersonnelRank } from "@/lib/personnel/ranks";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class InputValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputValidationError";
  }
}

export function parsePersonnelInput(value: unknown): PersonnelInput {
  const data = record(value, "Os dados do militar são inválidos.");
  const fullName = requiredText(data.fullName, "Informe o nome completo.", 160);
  const warName = requiredText(data.warName, "Informe o nome de guerra.", 100);
  const rank = requiredText(data.rank, "Informe o posto ou graduação.", 80);
  if (!isPersonnelRank(rank)) {
    throw new InputValidationError("Selecione um posto ou graduação válido.");
  }
  const functionalId = optionalText(
    data.functionalId,
    "O identificador funcional é inválido.",
    80,
  );
  const entryDate = requiredDate(data.entryDate, "Informe uma data de ingresso válida.");

  if (typeof data.active !== "boolean") {
    throw new InputValidationError("A situação ativa/inativa é obrigatória.");
  }

  const eligibilityData = record(
    data.eligibility,
    "As habilitações de Escalas são inválidas.",
  );
  if (
    typeof eligibilityData.canAuxiliary !== "boolean" ||
    typeof eligibilityData.canDriver !== "boolean"
  ) {
    throw new InputValidationError("Informe as habilitações de Escalas.");
  }
  if (eligibilityData.canDriver && !eligibilityData.canAuxiliary) {
    throw new InputValidationError(
      "O Condutor também deve estar habilitado para Auxiliar.",
    );
  }

  return {
    fullName,
    warName,
    rank,
    functionalId,
    entryDate,
    active: data.active,
    eligibility: {
      canAuxiliary: eligibilityData.canAuxiliary,
      canDriver: eligibilityData.canDriver,
    },
  };
}

export function parseUnavailabilityInput(
  value: unknown,
): UnavailabilityInput {
  const data = record(value, "Os dados da indisponibilidade são inválidos.");
  if (typeof data.personnelId !== "string" || !uuidPattern.test(data.personnelId)) {
    throw new InputValidationError("Selecione um militar válido.");
  }
  if (
    typeof data.kind !== "string" ||
    !unavailabilityKinds.includes(
      data.kind as (typeof unavailabilityKinds)[number],
    )
  ) {
    throw new InputValidationError("Selecione um tipo de indisponibilidade válido.");
  }

  const startDate = requiredDate(
    data.startDate,
    "Informe uma data inicial válida.",
  );
  const endDate = requiredDate(data.endDate, "Informe uma data final válida.");
  if (endDate < startDate) {
    throw new InputValidationError(
      "A data final não pode anteceder a data inicial.",
    );
  }

  const administrativeNote =
    data.administrativeNote === undefined
      ? ""
      : requiredText(data.administrativeNote, "A observação é inválida.", 500, true);

  return {
    personnelId: data.personnelId,
    kind: data.kind as UnavailabilityInput["kind"],
    startDate,
    endDate,
    administrativeNote,
  };
}

export function isUuid(value: string) {
  return uuidPattern.test(value);
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function record(
  value: unknown,
  message: string,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InputValidationError(message);
  }
  return value as Record<string, unknown>;
}

function requiredText(
  value: unknown,
  message: string,
  maxLength: number,
  allowEmpty = false,
) {
  if (typeof value !== "string") {
    throw new InputValidationError(message);
  }
  const normalized = value.trim();
  if ((!allowEmpty && !normalized) || normalized.length > maxLength) {
    throw new InputValidationError(message);
  }
  return normalized;
}

function optionalText(value: unknown, message: string, maxLength: number) {
  if (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "")
  ) {
    return null;
  }
  return requiredText(value, message, maxLength);
}

function requiredDate(value: unknown, message: string) {
  if (typeof value !== "string" || !isValidIsoDate(value)) {
    throw new InputValidationError(message);
  }
  return value;
}
