import type { ContinuityReport } from "@/lib/duty-rosters/continuity";
import type { SimulationMode, SimulationResult } from "@/lib/duty-rosters/simulation";

export type SavedGenerationKind = "scale" | "continuity";
export type SavedGenerationAdministrativeStatus =
  | "draft"
  | "in_review"
  | "awaiting_approval"
  | "archived";
export type SavedGenerationExperimentalDecision = "approved" | "rejected";
export type SavedGenerationParticipantOrigin =
  | "central_registry"
  | "synthetic"
  | "mixed"
  | "none";

export type SavedGenerationSummary = {
  id: string;
  canEdit: boolean;
  ownerLabel: string | null;
  sourceJobId: string;
  resultVersion: number;
  supersedesDraftId: string | null;
  kind: SavedGenerationKind;
  startDate: string;
  endDate: string;
  administrativeStatus: SavedGenerationAdministrativeStatus;
  draftVersion: number;
  administrativeUpdatedAt: string;
  generationStatus: string;
  mathematicalStatus: string;
  mode: SimulationMode;
  generatedAt: string;
  savedAt: string;
  lastCertifiedPhase: number;
  contractVersion: string;
  isFictitious: true;
  usesEmptyHistory: boolean;
  periodCount: number;
  serviceCount: number;
  experimentalDecision: SavedGenerationExperimentalDecision | null;
};

export type SavedGenerationPreparation = {
  linkedToCentralRegistry: boolean;
  experimental: boolean;
  usesEmptyHistory: boolean;
  provisional: boolean;
  participantOrigin: SavedGenerationParticipantOrigin;
  centralRegistryParticipantCount: number;
  syntheticParticipantCount: number;
  periodConflictCount: number;
  restConflictCount: number;
  snapshotIntegrity: boolean;
  historyMayBeStale: boolean;
  personnelMayHaveChanged: boolean;
  experimentalApprovalReady: boolean;
  experimentalApprovalBlockers: string[];
  publicationEnabled: false;
};

export type SavedGenerationEvent = {
  id: string;
  draftId: string;
  eventType: "status_transition" | "experimental_decision";
  previousStatus: SavedGenerationAdministrativeStatus | null;
  newStatus: SavedGenerationAdministrativeStatus | null;
  decision: SavedGenerationExperimentalDecision | null;
  expectedVersion: number;
  resultingVersion: number;
  idempotencyKey: string;
  observation: string | null;
  actorKind: "development_local" | "authenticated";
  actorId: string | null;
  actorLabel: string | null;
  occurredAt: string;
  readinessSnapshot?: Record<string, unknown> | null;
};

export type SavedGenerationAssignment = {
  periodIndex: number;
  date: string;
  role: "auxiliary" | "driver";
  participantSource: "personnel" | "synthetic";
  personnelId: string | null;
  participantRef: string;
  nameSnapshot: string;
  rankSnapshot: string | null;
  categorySnapshot: "officer" | "enlisted" | null;
};

export type SavedGenerationDetail =
  | (SavedGenerationSummary & {
      kind: "scale";
      result: SimulationResult;
      assignments: SavedGenerationAssignment[];
      generationContext: Record<string, unknown>;
      preparation: SavedGenerationPreparation;
    })
  | (SavedGenerationSummary & {
      kind: "continuity";
      result: ContinuityReport;
      assignments: SavedGenerationAssignment[];
      generationContext: Record<string, unknown>;
      preparation: SavedGenerationPreparation;
    });
