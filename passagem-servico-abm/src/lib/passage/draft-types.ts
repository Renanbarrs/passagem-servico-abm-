import type {
  AlterationsDraftData,
} from "@/components/alterations-data-form";
import type {
  FuelingDataDraft,
  FuelingDraft,
  ValidatedFueling,
} from "@/components/fueling-data-form";
import type { GeneralData } from "@/components/general-data-form";
import type {
  VehicleData,
  VehicleId,
} from "@/components/vehicle-data-form";

export type ServicePassageDraftData = {
  schemaVersion: 1;
  currentStep: number;
  highestUnlockedStep: number;
  generalData: GeneralData;
  vehicleData: Record<VehicleId, VehicleData>;
  fuelings: FuelingDataDraft;
  alterations: AlterationsDraftData;
};

type GeneralDataRequest = Omit<
  GeneralData,
  | "officerFullName"
  | "officerRank"
  | "officerCategory"
  | "auxiliaryFullName"
  | "auxiliaryRank"
  | "auxiliaryCategory"
  | "driverFullName"
  | "driverRank"
  | "driverCategory"
>;

type FuelingSnapshotFields =
  | "responsibleFullName"
  | "responsibleRank"
  | "responsibleCategory";

type FuelingDraftRequest = Omit<FuelingDraft, FuelingSnapshotFields>;
type ValidatedFuelingRequest = Omit<ValidatedFueling, FuelingSnapshotFields>;

export type ServicePassageDraftRequestData = Omit<
  ServicePassageDraftData,
  "generalData" | "fuelings"
> & {
  generalData: GeneralDataRequest;
  fuelings: Omit<FuelingDataDraft, "current" | "entries"> & {
    current: FuelingDraftRequest;
    entries: ValidatedFuelingRequest[];
  };
};

export type ServicePassageDraftStatus = "draft" | "finalized";

export type ServicePassageDraftSummary = {
  id: string;
  status: ServicePassageDraftStatus;
  canEdit: boolean;
  draftVersion: number;
  createdAt: string;
  updatedAt: string;
  finalizedAt: string | null;
  servicePassageId: string | null;
  startDate: string | null;
  endDate: string | null;
  ownerLabel: string | null;
};

export type FinalizedServicePassageSummary = ServicePassageDraftSummary & {
  status: "finalized";
  canEdit: false;
  finalizedAt: string;
  servicePassageId: string;
};

export type ServicePassageDraft = ServicePassageDraftSummary & {
  data: ServicePassageDraftData;
};

export function toServicePassageDraftRequestData(
  data: ServicePassageDraftData,
): ServicePassageDraftRequestData {
  const generalData = omitFields(data.generalData, [
    "officerFullName",
    "officerRank",
    "officerCategory",
    "auxiliaryFullName",
    "auxiliaryRank",
    "auxiliaryCategory",
    "driverFullName",
    "driverRank",
    "driverCategory",
  ] as const);
  if (data.generalData.officerId) generalData.officerName = "";
  if (data.generalData.auxiliaryId) generalData.auxiliaryName = "";
  if (data.generalData.driverId) generalData.driverName = "";
  const withoutFuelingSnapshots = <T extends FuelingDraft | ValidatedFueling>(
    fueling: T,
  ) => {
    const request = omitFields(fueling, [
      "responsibleFullName",
      "responsibleRank",
      "responsibleCategory",
    ] as const);
    if (fueling.responsibleId) request.responsible = "";
    return request;
  };

  return {
    ...data,
    generalData,
    fuelings: {
      ...data.fuelings,
      current: withoutFuelingSnapshots(data.fuelings.current),
      entries: data.fuelings.entries.map(withoutFuelingSnapshots),
    },
  };
}

export function stableStringifyPassageDraftData(
  value: ServicePassageDraftData,
): string {
  return stableStringify(value);
}

export function stableStringifyPassageDraftRequestData(
  value: ServicePassageDraftRequestData,
): string {
  return stableStringify(value);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function omitFields<T extends object, K extends keyof T>(
  value: T,
  fields: readonly K[],
): Omit<T, K> {
  const result = { ...value };
  for (const field of fields) Reflect.deleteProperty(result, field);
  return result;
}
