import type {
  AlterationsDraftData,
} from "@/components/alterations-data-form";
import type {
  FuelingDataDraft,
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

export type ServicePassageDraftStatus = "draft" | "finalized";

export type ServicePassageDraftSummary = {
  id: string;
  status: ServicePassageDraftStatus;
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
  finalizedAt: string;
  servicePassageId: string;
};

export type ServicePassageDraft = ServicePassageDraftSummary & {
  data: ServicePassageDraftData;
};

export function stableStringifyPassageDraftData(
  value: ServicePassageDraftData,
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
