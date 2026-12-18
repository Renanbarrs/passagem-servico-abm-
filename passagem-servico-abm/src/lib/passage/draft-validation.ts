import type {
  ActionsBySector,
  Occurrence,
  OccurrenceDraft,
} from "@/components/alterations-data-form";
import {
  occurrenceCategories,
  noChangeText,
} from "@/lib/passage/constants";
import type {
  FuelingDraft,
  ValidatedFueling,
} from "@/components/fueling-data-form";
import type { GeneralData } from "@/components/general-data-form";
import type {
  VehicleData,
  VehicleId,
} from "@/components/vehicle-data-form";
import type { ServicePassageDraftData } from "@/lib/passage/draft-types";
import { InputValidationError, isUuid } from "@/lib/personnel/validation";
import type { PersonnelCategory } from "@/lib/personnel/ranks";
import {
  isValidDateInput,
  isValidTimeInput,
} from "@/lib/passage/validation";

const vehicleIds: VehicleId[] = ["APS-112", "AR-99"];
const sectors: (keyof ActionsBySector)[] = [
  "Frota",
  "Patrimônio",
  "Pessoal",
];
const dataSizeLimit = 1_000_000;

export type PassageDraftPersonnelReference = {
  referenceKey: string;
  role: "officer" | "auxiliary" | "driver" | "fueling_responsible";
  personnelId: string;
};

export function parseServicePassageDraftData(
  value: unknown,
): ServicePassageDraftData {
  if (!isServicePassageDraftData(value)) {
    throw new InputValidationError(
      "Os dados do rascunho não correspondem ao formulário da Passagem.",
    );
  }
  if (JSON.stringify(value).length > dataSizeLimit) {
    throw new InputValidationError(
      "O rascunho excede o limite de dados permitido.",
    );
  }
  return value;
}

export function parseServicePassageDraftRequestData(
  value: unknown,
): ServicePassageDraftData {
  if (!isRecord(value)) return parseServicePassageDraftData(value);
  const generalData = isRecord(value.generalData)
    ? addNullableFields(value.generalData, [
        "officerFullName",
        "officerRank",
        "officerCategory",
        "auxiliaryFullName",
        "auxiliaryRank",
        "auxiliaryCategory",
        "driverFullName",
        "driverRank",
        "driverCategory",
      ])
    : value.generalData;
  const fuelings = isRecord(value.fuelings)
    ? {
        ...value.fuelings,
        entries: Array.isArray(value.fuelings.entries)
          ? value.fuelings.entries.map((entry) =>
              isRecord(entry)
                ? addNullableFields(entry, [
                    "responsibleFullName",
                    "responsibleRank",
                    "responsibleCategory",
                  ])
                : entry,
            )
          : value.fuelings.entries,
        current: isRecord(value.fuelings.current)
          ? addNullableFields(value.fuelings.current, [
              "responsibleFullName",
              "responsibleRank",
              "responsibleCategory",
            ])
          : value.fuelings.current,
      }
    : value.fuelings;
  return parseServicePassageDraftData({
    ...value,
    generalData,
    fuelings,
  });
}

export function collectPassageDraftPersonnelReferences(
  data: ServicePassageDraftData,
): PassageDraftPersonnelReference[] {
  const references: PassageDraftPersonnelReference[] = [];
  addReference(references, "officer", "officer", data.generalData.officerId);
  addReference(
    references,
    "auxiliary",
    "auxiliary",
    data.generalData.auxiliaryId,
  );
  addReference(references, "driver", "driver", data.generalData.driverId);
  for (const fueling of data.fuelings.entries) {
    addReference(
      references,
      `fueling:${fueling.id}`,
      "fueling_responsible",
      fueling.responsibleId,
    );
  }
  addReference(
    references,
    `fueling-current:${data.fuelings.current.id}`,
    "fueling_responsible",
    data.fuelings.current.responsibleId,
  );
  return references;
}

function addReference(
  references: PassageDraftPersonnelReference[],
  referenceKey: string,
  role: PassageDraftPersonnelReference["role"],
  personnelId: string | null,
) {
  if (personnelId) references.push({ referenceKey, role, personnelId });
}

function isServicePassageDraftData(
  value: unknown,
): value is ServicePassageDraftData {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "schemaVersion",
      "currentStep",
      "highestUnlockedStep",
      "generalData",
      "vehicleData",
      "fuelings",
      "alterations",
    ]) ||
    value.schemaVersion !== 1 ||
    !isStep(value.currentStep) ||
    !isStep(value.highestUnlockedStep) ||
    value.currentStep > value.highestUnlockedStep ||
    !isGeneralData(value.generalData) ||
    !isVehicleData(value.vehicleData) ||
    !isFuelingData(value.fuelings) ||
    !isAlterationsData(value.alterations)
  ) {
    return false;
  }
  return true;
}

function isGeneralData(value: unknown): value is GeneralData {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "startDate",
      "startTime",
      "endDate",
      "endTime",
      "officerName",
      "officerId",
      "officerSource",
      "officerFullName",
      "officerRank",
      "officerCategory",
      "auxiliaryName",
      "auxiliaryId",
      "auxiliaryFullName",
      "auxiliaryRank",
      "auxiliaryCategory",
      "driverName",
      "driverId",
      "driverFullName",
      "driverRank",
      "driverCategory",
    ]) ||
    !isDateText(value.startDate) ||
    !isTimeText(value.startTime) ||
    !isDateText(value.endDate) ||
    !isTimeText(value.endTime) ||
    !isBoundedText(value.officerName, 200) ||
    !isNullableUuid(value.officerId) ||
    !isOfficerSource(value.officerSource) ||
    !isNullableText(value.officerFullName, 200) ||
    !isNullableText(value.officerRank, 80) ||
    !isPersonnelCategory(value.officerCategory) ||
    !isBoundedText(value.auxiliaryName, 200) ||
    !isNullableUuid(value.auxiliaryId) ||
    !isNullableText(value.auxiliaryFullName, 200) ||
    !isNullableText(value.auxiliaryRank, 80) ||
    !isPersonnelCategory(value.auxiliaryCategory) ||
    !isBoundedText(value.driverName, 200) ||
    !isNullableUuid(value.driverId) ||
    !isNullableText(value.driverFullName, 200) ||
    !isNullableText(value.driverRank, 80) ||
    !isPersonnelCategory(value.driverCategory)
  ) {
    return false;
  }

  if (value.officerId && value.officerSource !== "registered") return false;
  if (!value.officerId && value.officerSource === "registered") return false;
  return true;
}

function isVehicleData(
  value: unknown,
): value is Record<VehicleId, VehicleData> {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, vehicleIds) ||
    vehicleIds.some((id) => !isVehicle(value[id]))
  ) {
    return false;
  }
  return true;
}

function isVehicle(value: unknown): value is VehicleData {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, [
      "status",
      "initialOdometer",
      "finalOdometer",
      "tankLevel",
      "notes",
    ]) &&
    (value.status === "Operacional" || value.status === "Baixada") &&
    isBoundedText(value.initialOdometer, 32) &&
    isBoundedText(value.finalOdometer, 32) &&
    isBoundedText(value.tankLevel, 40) &&
    isBoundedText(value.notes, 2000)
  );
}

function isFuelingData(value: unknown): value is ServicePassageDraftData["fuelings"] {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["entries", "current", "nextId"]) ||
    !Array.isArray(value.entries) ||
    value.entries.length > 200 ||
    !value.entries.every(isValidatedFueling) ||
    !isFuelingDraft(value.current) ||
    !isPositiveInteger(value.nextId)
  ) {
    return false;
  }

  const { current, entries, nextId } = value;
  return (
    new Set(entries.map((entry) => entry.id)).size === entries.length &&
    !entries.some((entry) => entry.id === current.id) &&
    nextId > Math.max(0, current.id, ...entries.map((entry) => entry.id))
  );
}

function isFuelingDraft(value: unknown): value is FuelingDraft {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, [
      "id",
      "vehicleId",
      "date",
      "time",
      "responsible",
      "responsibleId",
      "responsibleFullName",
      "responsibleRank",
      "responsibleCategory",
      "odometer",
      "liters",
      "amount",
      "balance",
      "receiptName",
    ]) &&
    isNonNegativeInteger(value.id) &&
    isVehicleIdOrEmpty(value.vehicleId) &&
    isDateText(value.date) &&
    isTimeText(value.time) &&
    isBoundedText(value.responsible, 200) &&
    isNullableUuid(value.responsibleId) &&
    isNullableText(value.responsibleFullName, 200) &&
    isNullableText(value.responsibleRank, 80) &&
    isPersonnelCategory(value.responsibleCategory) &&
    isBoundedText(value.odometer, 32) &&
    isBoundedText(value.liters, 32) &&
    isBoundedText(value.amount, 32) &&
    isBoundedText(value.balance, 32) &&
    isReceiptName(value.receiptName)
  );
}

function isValidatedFueling(value: unknown): value is ValidatedFueling {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, [
      "id",
      "vehicleId",
      "date",
      "time",
      "responsible",
      "responsibleId",
      "responsibleFullName",
      "responsibleRank",
      "responsibleCategory",
      "odometer",
      "liters",
      "amount",
      "balance",
      "receiptName",
    ]) &&
    isNonNegativeInteger(value.id) &&
    isVehicleId(value.vehicleId) &&
    isDateText(value.date) &&
    isTimeText(value.time) &&
    isBoundedText(value.responsible, 200) &&
    isUuidText(value.responsibleId) &&
    isNullableText(value.responsibleFullName, 200) &&
    isNullableText(value.responsibleRank, 80) &&
    isPersonnelCategory(value.responsibleCategory) &&
    typeof value.odometer === "number" &&
    Number.isSafeInteger(value.odometer) &&
    value.odometer >= 0 &&
    isNonNegativeNumber(value.liters) &&
    isNonNegativeNumber(value.amount) &&
    isNonNegativeNumber(value.balance) &&
    isReceiptName(value.receiptName)
  );
}

function isAlterationsData(
  value: unknown,
): value is ServicePassageDraftData["alterations"] {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "occurrences",
      "current",
      "actionsBySector",
      "nextId",
    ]) ||
    !Array.isArray(value.occurrences) ||
    value.occurrences.length > 200 ||
    !value.occurrences.every(isOccurrence) ||
    !isOccurrenceDraft(value.current) ||
    !isActionsBySector(value.actionsBySector) ||
    !isPositiveInteger(value.nextId)
  ) {
    return false;
  }

  const noChangeOccurrences = value.occurrences.filter(
    (item) => item.isNoChange,
  );
  return (
    value.nextId >
      Math.max(0, ...value.occurrences.map((item) => item.id)) &&
    (noChangeOccurrences.length === 0 ||
      (noChangeOccurrences.length === 1 &&
        value.occurrences.length === 1))
  );
}

function isOccurrence(value: unknown): value is Occurrence {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "id",
      "isNoChange",
      "category",
      "date",
      "time",
      "description",
    ]) ||
    !isPositiveInteger(value.id) ||
    typeof value.isNoChange !== "boolean" ||
    !isBoundedText(value.category, 100) ||
    !isDateText(value.date) ||
    !isTimeText(value.time) ||
    !isBoundedText(value.description, 4000)
  ) {
    return false;
  }

  if (value.isNoChange) {
    return (
      value.category === "Sem alteração" &&
      value.description === noChangeText &&
      value.date === "" &&
      value.time === ""
    );
  }
  return (
    occurrenceCategories.some((category) => category === value.category) &&
    Boolean(value.description.trim())
  );
}

function isOccurrenceDraft(value: unknown): value is OccurrenceDraft {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, ["category", "date", "time", "description"]) &&
    (value.category === "" ||
      occurrenceCategories.some((category) => category === value.category)) &&
    isDateText(value.date) &&
    isTimeText(value.time) &&
    isBoundedText(value.description, 4000)
  );
}

function isActionsBySector(value: unknown): value is ActionsBySector {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, sectors) &&
    sectors.every((sector) => isBoundedText(value[sector], 4000))
  );
}

function isDateText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 10 &&
    (!value || isValidDateInput(value))
  );
}

function isTimeText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 5 &&
    (!value || isValidTimeInput(value))
  );
}

function isBoundedText(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.length <= maximum;
}

function isNullableText(value: unknown, maximum: number): value is string | null {
  return value === null || isBoundedText(value, maximum);
}

function isNullableUuid(value: unknown): value is string | null {
  return value === null || isUuidText(value);
}

function isUuidText(value: unknown): value is string {
  return typeof value === "string" && isUuid(value);
}

function isPersonnelCategory(value: unknown): value is PersonnelCategory | null {
  return value === null || value === "officer" || value === "enlisted";
}

function isOfficerSource(
  value: unknown,
): value is GeneralData["officerSource"] {
  return (
    value === undefined ||
    value === null ||
    value === "registered" ||
    value === "external" ||
    value === "unlinked"
  );
}

function isReceiptName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 255 &&
    !/[\\/\u0000-\u001f]/.test(value)
  );
}

function isVehicleId(value: unknown): value is VehicleId {
  return value === "APS-112" || value === "AR-99";
}

function isVehicleIdOrEmpty(value: unknown): value is VehicleId | "" {
  return value === "" || isVehicleId(value);
}

function isStep(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 4
  );
}

function isPositiveInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1
  );
}

function isNonNegativeInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function addNullableFields(
  value: Record<string, unknown>,
  fields: readonly string[],
) {
  const result = { ...value };
  for (const field of fields) {
    if (!(field in result) || result[field] === undefined) {
      result[field] = null;
    }
  }
  return result;
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
) {
  return Object.keys(value).every((key) => allowed.includes(key));
}
