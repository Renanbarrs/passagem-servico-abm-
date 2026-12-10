import type { PersonnelCategory } from "@/lib/personnel/ranks";

export type DutyRoster = {
  date: string;
  officerName: string;
  officerId?: string | null;
  officerFullName?: string | null;
  officerRank?: string | null;
  officerCategory?: PersonnelCategory | null;
  auxiliaryName: string;
  auxiliaryId?: string | null;
  auxiliaryFullName?: string | null;
  auxiliaryRank?: string | null;
  auxiliaryCategory?: PersonnelCategory | null;
  driverName: string;
  driverId?: string | null;
  driverFullName?: string | null;
  driverRank?: string | null;
  driverCategory?: PersonnelCategory | null;
  notes: string;
  updatedAt: string;
};
