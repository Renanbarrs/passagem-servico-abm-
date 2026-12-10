import type { PersonnelCategory } from "@/lib/personnel/ranks";

export type ScaleEligibilityInput = {
  canAuxiliary: boolean;
  canDriver: boolean;
};

export type PersonnelInput = {
  fullName: string;
  warName: string;
  rank: string;
  functionalId: string | null;
  entryDate: string;
  active: boolean;
  eligibility: ScaleEligibilityInput;
};

export type PersonnelRecord = {
  id: string;
  fullName: string;
  warName: string;
  rank: string;
  category: PersonnelCategory;
  functionalId: string | null;
  entryDate: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  eligibility: {
    canAuxiliary: boolean;
    canDriver: boolean;
    validFrom: string;
    validUntil: string | null;
  } | null;
};

export const unavailabilityKinds = [
  "vacation",
  "leave",
  "course",
  "other",
] as const;

export type UnavailabilityKind = (typeof unavailabilityKinds)[number];
export type UnavailabilityStatus = "active" | "cancelled";

export type UnavailabilityInput = {
  personnelId: string;
  kind: UnavailabilityKind;
  startDate: string;
  endDate: string;
  administrativeNote: string;
};

export type UnavailabilityRecord = UnavailabilityInput & {
  id: string;
  status: UnavailabilityStatus;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
};

export type ScaleEligibilityRecord = {
  id: string;
  fullName: string;
  warName: string;
  rank: string;
  category: PersonnelCategory;
  active: boolean;
  entryDate: string;
  eligibilities: Array<{
    canAuxiliary: boolean;
    canDriver: boolean;
    validFrom: string;
    validUntil: string | null;
  }>;
  unavailabilities: Array<{
    startDate: string;
    endDate: string;
  }>;
}

export type PersonnelSelectionOption = {
  id: string;
  name: string;
  fullName: string;
  rank: string;
  category: PersonnelCategory;
  active: true;
  canAuxiliary: boolean;
  canDriver: boolean;
};
