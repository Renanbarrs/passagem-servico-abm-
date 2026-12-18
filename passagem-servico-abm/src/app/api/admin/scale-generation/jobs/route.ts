import {
  apiErrorResponse,
  readJson,
} from "@/lib/personnel/api";
import {
  createGenerationJob,
  GenerationJobConflictError,
  toPublicGenerationJob,
} from "@/lib/duty-rosters/generation-jobs";
import {
  createSimulationCandidates,
  getSimulationEndDate,
  type SimulationMode,
} from "@/lib/duty-rosters/simulation";
import { getScaleEligibilitySnapshot } from "@/lib/personnel/repository";
import { InputValidationError, isValidIsoDate } from "@/lib/personnel/validation";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

export async function POST(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.generate,
  );
  if (access instanceof Response) return access;

  try {
    const body = await readJson(request);
    if (!isRecord(body) || !hasExpectedKeys(body)) {
      throw new InputValidationError(
        "A solicitação deve conter apenas data, modo e a confirmação experimental.",
      );
    }
    const { startDate, mode, emptyHistoryConfirmed } = body;
    if (typeof startDate !== "string" || !isValidIsoDate(startDate)) {
      throw new InputValidationError("Informe uma data inicial válida.");
    }
    if (!isSimulationMode(mode)) {
      throw new InputValidationError("Selecione um modo de geração válido.");
    }
    if (emptyHistoryConfirmed !== true) {
      throw new InputValidationError(
        "Confirme que esta é uma simulação fictícia com histórico vazio.",
      );
    }

    const endDate = getSimulationEndDate(startDate);
    const snapshot = await getScaleEligibilitySnapshot(
      startDate,
      endDate,
      true,
    );
    const { records } = snapshot;
    const candidates = createSimulationCandidates(records, startDate, endDate);
    if (candidates.length === 0) {
      throw new InputValidationError(
        "Não há militares fictícios ativos, habilitados e disponíveis para os dez dias selecionados.",
      );
    }

    return Response.json(
      {
        data: toPublicGenerationJob(createGenerationJob({
          startDate,
          endDate,
          mode,
          candidates,
          sourceSnapshotAt: snapshot.sourceSnapshotAt,
        }, access.id)),
      },
      { status: 202 },
    );
  } catch (error) {
    if (error instanceof GenerationJobConflictError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    return apiErrorResponse(error);
  }
}

function isSimulationMode(value: unknown): value is SimulationMode {
  return value === "certified" || value === "operational_provisional";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExpectedKeys(value: Record<string, unknown>) {
  const keys = Object.keys(value).sort();
  return (
    keys.length === 3 &&
    keys[0] === "emptyHistoryConfirmed" &&
    keys[1] === "mode" &&
    keys[2] === "startDate"
  );
}
