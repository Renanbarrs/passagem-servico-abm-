"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import AlterationsDataForm, {
  createInitialAlterationsData,
  type AlterationsData,
  type AlterationsDraftData,
} from "@/components/alterations-data-form";
import FuelingDataForm, {
  createInitialFuelingData,
  type FuelingDataDraft,
  type ValidatedFueling,
} from "@/components/fueling-data-form";
import GeneralDataForm, {
  createInitialGeneralData,
  type GeneralData,
} from "@/components/general-data-form";
import PassageReview from "@/components/passage-review";
import VehicleDataForm, {
  createInitialVehicleData,
  type VehicleData,
  type VehicleId,
} from "@/components/vehicle-data-form";
import { authClient } from "@/lib/auth-client";
import {
  hasPortalPermission,
  portalPermissions,
} from "@/lib/auth/permissions";
import {
  parseServicePassageDraftData,
} from "@/lib/passage/draft-validation";
import {
  stableStringifyPassageDraftData,
  toServicePassageDraftRequestData,
  type ServicePassageDraft,
  type ServicePassageDraftData,
  type ServicePassageDraftStatus,
  type ServicePassageDraftSummary,
} from "@/lib/passage/draft-types";

const steps = [
  "Dados gerais",
  "Viaturas",
  "Abastecimentos",
  "Alterações e providências",
  "Conferência",
];

export default function PassageWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedDraftId = searchParams.get("draftId");
  const { data: session } = authClient.useSession();
  const canReadAllDrafts = hasPortalPermission(
    session?.user.role,
    portalPermissions.servicePassage.readAll,
  );
  const [initialDraftData] = useState<ServicePassageDraftData>(
    createInitialPassageDraftData,
  );
  const [draftData, setDraftData] =
    useState<ServicePassageDraftData>(initialDraftData);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [draftVersion, setDraftVersion] = useState(0);
  const [draftStatus, setDraftStatus] =
    useState<ServicePassageDraftStatus>("draft");
  const [canEditDraft, setCanEditDraft] = useState(() => !requestedDraftId);
  const [creationIdempotencyKey, setCreationIdempotencyKey] = useState<
    string | null
  >(null);
  const [savedDataKey, setSavedDataKey] = useState(() =>
    stableStringifyPassageDraftData(initialDraftData),
  );
  const [formRevision, setFormRevision] = useState(0);
  const [drafts, setDrafts] = useState<ServicePassageDraftSummary[]>([]);
  const [draftListLoading, setDraftListLoading] = useState(true);
  const [draftListError, setDraftListError] = useState("");
  const [pendingOperation, setPendingOperation] = useState<
    "loading" | "saving" | "finalizing" | null
  >(null);
  const [saveError, setSaveError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const [requestedDraftErrorId, setRequestedDraftErrorId] = useState<
    string | null
  >(null);
  const [resolvedRequestedDraftId, setResolvedRequestedDraftId] = useState<
    string | null
  >(null);
  const [pendingOpen, setPendingOpen] = useState<
    { kind: "new" } | { kind: "saved"; id: string } | null
  >(null);
  const currentStep = draftData.currentStep;
  const highestUnlockedStep = draftData.highestUnlockedStep;
  const generalData = draftData.generalData;
  const vehicleData = draftData.vehicleData;
  const fuelings = draftData.fuelings.entries;
  const occurrences = draftData.alterations.occurrences;
  const actionsBySector = draftData.alterations.actionsBySector;
  const currentDraftDataKey = stableStringifyPassageDraftData(draftData);
  const isDirty = currentDraftDataKey !== savedDataKey;
  const isFinalized = draftStatus === "finalized";
  const requestedDraftLoading = Boolean(
    requestedDraftId &&
      requestedDraftId !== requestedDraftErrorId &&
      requestedDraftId !== resolvedRequestedDraftId,
  );
  const isReadOnly = isFinalized || !canEditDraft || requestedDraftLoading;
  const canSave = !isReadOnly && (!draftId || isDirty);
  const isLoadingDraft =
    pendingOperation === "loading" || requestedDraftLoading;
  const savePending = pendingOperation !== null || requestedDraftLoading;

  const handleGeneralDraftChange = useCallback((data: GeneralData) => {
    setDraftData((current) => ({ ...current, generalData: data }));
  }, [setDraftData]);

  const handleVehicleDraftChange = useCallback(
    (data: Record<VehicleId, VehicleData>) => {
      setDraftData((current) => ({ ...current, vehicleData: data }));
    },
    [setDraftData],
  );

  const handleFuelingDraftChange = useCallback((data: FuelingDataDraft) => {
    setDraftData((current) => ({ ...current, fuelings: data }));
  }, [setDraftData]);

  const handleAlterationsDraftChange = useCallback(
    (data: AlterationsDraftData) => {
      setDraftData((current) => ({ ...current, alterations: data }));
    },
    [setDraftData],
  );

  function handleGeneralDataEdit() {
    setDraftData((current) => ({
      ...current,
      highestUnlockedStep: current.highestUnlockedStep > 0
        ? 0
        : current.highestUnlockedStep,
      currentStep: 0,
    }));
  }

  function handleGeneralDataContinue(data: GeneralData) {
    setDraftData((current) => ({
      ...current,
      generalData: data,
      highestUnlockedStep: Math.max(current.highestUnlockedStep, 1),
      currentStep: 1,
    }));
  }

  function handleVehicleEdit() {
    setDraftData((current) =>
      current.highestUnlockedStep > 1
        ? { ...current, highestUnlockedStep: 1, currentStep: 1 }
        : current,
    );
  }

  function handleVehicleContinue(data: Record<VehicleId, VehicleData>) {
    setDraftData((current) => ({
      ...current,
      vehicleData: data,
      highestUnlockedStep: Math.max(current.highestUnlockedStep, 2),
      currentStep: 2,
    }));
  }

  function handleFuelingEdit() {
    setDraftData((current) =>
      current.highestUnlockedStep > 2
        ? { ...current, highestUnlockedStep: 2, currentStep: 2 }
        : current,
    );
  }

  function handleAlterationEdit() {
    setDraftData((current) =>
      current.highestUnlockedStep > 3
        ? { ...current, highestUnlockedStep: 3, currentStep: 3 }
        : current,
    );
  }

  function handleAlterationsContinue(data: AlterationsData) {
    setDraftData((current) => ({
      ...current,
      alterations: {
        ...current.alterations,
        occurrences: data.occurrences,
        actionsBySector: data.actionsBySector,
      },
      highestUnlockedStep: Math.max(current.highestUnlockedStep, 4),
      currentStep: 4,
    }));
  }

  function handleFuelingsContinue(data: ValidatedFueling[]) {
    setDraftData((current) => ({
      ...current,
      fuelings: { ...current.fuelings, entries: data },
      highestUnlockedStep: Math.max(current.highestUnlockedStep, 3),
      currentStep: 3,
    }));
  }

  const refreshDrafts = useCallback(async () => {
    setDraftListLoading(true);
    setDraftListError("");
    try {
      setDrafts(await fetchPassageDraftSummaries());
    } catch (cause) {
      setDraftListError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível consultar os rascunhos salvos.",
      );
    } finally {
      setDraftListLoading(false);
    }
  }, [setDrafts, setDraftListError, setDraftListLoading]);

  useEffect(() => {
    let active = true;
    const loadInitialDrafts = async () => {
      try {
        const loadedDrafts = await fetchPassageDraftSummaries();
        if (!active) return;
        setDrafts(loadedDrafts);
        setDraftListError("");
      } catch (cause) {
        if (active) {
          setDraftListError(
            cause instanceof Error
              ? cause.message
              : "Não foi possível consultar os rascunhos salvos.",
          );
        }
      } finally {
        if (active) setDraftListLoading(false);
      }
    };

    void loadInitialDrafts();
    return () => {
      active = false;
    };
  }, [setDrafts, setDraftListError, setDraftListLoading]);

  const applyLoadedDraft = useCallback((loaded: ServicePassageDraft) => {
    setDraftData(loaded.data);
    setDraftId(loaded.id);
    setDraftVersion(loaded.draftVersion);
    setDraftStatus(loaded.status);
    setCanEditDraft(loaded.canEdit);
    setCreationIdempotencyKey(null);
    setSavedDataKey(stableStringifyPassageDraftData(loaded.data));
    setFormRevision((revision) => revision + 1);
    setSaveMessage(
      loaded.status === "finalized"
        ? `Passagem finalizada no ambiente local · registro ${loaded.servicePassageId}.`
        : `Rascunho da versão ${loaded.draftVersion} recuperado do PostgreSQL.`,
    );
  }, [
    setCreationIdempotencyKey,
    setDraftData,
    setDraftId,
    setDraftStatus,
    setDraftVersion,
    setFormRevision,
    setSaveMessage,
    setSavedDataKey,
  ]);

  const loadDraft = useCallback(async (id: string) => {
    setPendingOperation("loading");
    setCanEditDraft(false);
    setSaveError("");
    setSaveMessage("");
    try {
      const loaded = await fetchServicePassageDraft(id);
      applyLoadedDraft(loaded);
      setRequestedDraftErrorId(null);
      setResolvedRequestedDraftId(id);
      router.replace(`/nova-passagem?draftId=${encodeURIComponent(id)}`, {
        scroll: false,
      });
    } catch (cause) {
      setSaveError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível recuperar a passagem salva.",
      );
    } finally {
      setPendingOperation(null);
    }
  }, [
    applyLoadedDraft,
    setPendingOperation,
    setRequestedDraftErrorId,
    setResolvedRequestedDraftId,
    setSaveError,
    setSaveMessage,
    router,
  ]);

  useEffect(() => {
    if (!requestedDraftId || requestedDraftId === resolvedRequestedDraftId) {
      return;
    }
    let active = true;
    const loadRequestedDraft = async () => {
      try {
        const loaded = await fetchServicePassageDraft(requestedDraftId);
        if (!active) return;
        applyLoadedDraft(loaded);
        setRequestedDraftErrorId(null);
        setResolvedRequestedDraftId(requestedDraftId);
        setSaveError("");
      } catch (cause) {
        if (!active) return;
        setRequestedDraftErrorId(requestedDraftId);
        setSaveMessage("");
        setSaveError(
          cause instanceof Error
            ? cause.message
            : "Não foi possível recuperar a passagem salva.",
        );
      }
    };

    void loadRequestedDraft();
    return () => {
      active = false;
    };
  }, [
    applyLoadedDraft,
    requestedDraftId,
    resolvedRequestedDraftId,
    setRequestedDraftErrorId,
    setResolvedRequestedDraftId,
    setSaveError,
    setSaveMessage,
  ]);

  function resetToNewDraft() {
    const initialData = createInitialPassageDraftData();
    setDraftData(initialData);
    setDraftId(null);
    setDraftVersion(0);
    setDraftStatus("draft");
    setCanEditDraft(true);
    setCreationIdempotencyKey(null);
    setSavedDataKey(stableStringifyPassageDraftData(initialData));
    setFormRevision((revision) => revision + 1);
    setSaveError("");
    setSaveMessage("");
  }

  function requestNewDraft() {
    if (isDirty) {
      setPendingOpen({ kind: "new" });
      return;
    }
    resetToNewDraft();
  }

  function requestOpenDraft(id: string) {
    if (isDirty) {
      setPendingOpen({ kind: "saved", id });
      return;
    }
    void loadDraft(id);
  }

  function discardAndContinue() {
    const target = pendingOpen;
    setPendingOpen(null);
    if (!target) return;
    if (target.kind === "new") {
      resetToNewDraft();
    } else {
      void loadDraft(target.id);
    }
  }

  async function saveDraft() {
    if (savePending || isReadOnly) return;
    setPendingOperation("saving");
    setSaveError("");
    setSaveMessage("");
    const dataToSave = draftData;
    const submittedDataKey = stableStringifyPassageDraftData(dataToSave);
    const idempotencyKey =
      draftId === null
        ? creationIdempotencyKey ?? crypto.randomUUID()
        : null;
    if (idempotencyKey && creationIdempotencyKey === null) {
      setCreationIdempotencyKey(idempotencyKey);
    }

    try {
      const response = await fetch(
        draftId
          ? `/api/service-passages/drafts/${encodeURIComponent(draftId)}`
          : "/api/service-passages/drafts",
        {
          method: draftId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            draftId
              ? {
                  expectedVersion: draftVersion,
                  data: toServicePassageDraftRequestData(dataToSave),
                }
              : {
                  idempotencyKey,
                  data: toServicePassageDraftRequestData(dataToSave),
                },
          ),
        },
      );
      const payload: unknown = await response.json();
      if (!response.ok) throw new Error(readError(payload));
      if (!isRecord(payload) || !isServicePassageDraft(payload.data)) {
        throw new Error("A API não confirmou o rascunho salvo.");
      }

      const saved = payload.data;
      setDraftId(saved.id);
      setDraftVersion(saved.draftVersion);
      setDraftStatus(saved.status);
      setCanEditDraft(saved.canEdit);
      setCreationIdempotencyKey(null);
      const savedKey = stableStringifyPassageDraftData(saved.data);
      setSavedDataKey(savedKey);
      setDraftData((current) =>
        stableStringifyPassageDraftData(current) === submittedDataKey
          ? saved.data
          : current,
      );
      setSaveMessage(
        `Rascunho salvo no PostgreSQL · versão ${saved.draftVersion}.`,
      );
      void refreshDrafts();
    } catch (cause) {
      setSaveError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível salvar o rascunho.",
      );
    } finally {
      setPendingOperation(null);
    }
  }

  async function finalizeDraft() {
    if (savePending || isReadOnly) return;
    if (!draftId) {
      setSaveError("Salve o rascunho antes de finalizar a passagem.");
      return;
    }
    if (isDirty) {
      setSaveError("Salve as alterações pendentes antes de finalizar.");
      return;
    }

    setPendingOperation("finalizing");
    setSaveError("");
    setSaveMessage("");
    try {
      const response = await fetch(
        `/api/service-passages/drafts/${encodeURIComponent(draftId)}/finalize`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedVersion: draftVersion }),
        },
      );
      const payload: unknown = await response.json();
      if (!response.ok) throw new Error(readError(payload));
      if (
        !isRecord(payload) ||
        !isServicePassageDraft(payload.data) ||
        payload.data.status !== "finalized" ||
        !payload.data.servicePassageId
      ) {
        throw new Error("A API não confirmou a finalização local da passagem.");
      }

      const finalized = payload.data;
      setDraftStatus(finalized.status);
      setDraftVersion(finalized.draftVersion);
      setCanEditDraft(finalized.canEdit);
      setDraftData(finalized.data);
      setSavedDataKey(stableStringifyPassageDraftData(finalized.data));
      setFormRevision((revision) => revision + 1);
      setSaveMessage(
        `Registro local finalizado no PostgreSQL · ${finalized.servicePassageId}.`,
      );
      router.replace(
        `/nova-passagem?draftId=${encodeURIComponent(finalized.id)}`,
        { scroll: false },
      );
      void refreshDrafts();
    } catch (cause) {
      setSaveError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível finalizar a passagem local.",
      );
    } finally {
      setPendingOperation(null);
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <section
        aria-labelledby="passage-drafts-title"
        className="border-b border-slate-200 bg-slate-50/70 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#356cf0]">
              {isFinalized
                ? "Registro finalizado · PostgreSQL local"
                : "Rascunhos persistidos · PostgreSQL local"}
            </p>
            <p className="mt-1 text-[11px] leading-5 text-slate-600">
              Desenvolvimento local: Usuário consulta tudo e edita/finaliza
              apenas o próprio rascunho; Administrador pode editar rascunhos
              de qualquer conta. Finalizados são somente leitura.
            </p>
            <h2
              className="mt-1 text-sm font-bold text-slate-900"
              id="passage-drafts-title"
            >
              {isFinalized
                ? "Passagem finalizada localmente"
                : draftId
                  ? "Passagem em edição"
                  : "Nova passagem de serviço"}
            </h2>
            <p className="mt-1 text-xs text-slate-600" role="status">
              {savePending
                ? isLoadingDraft
                  ? "Carregando rascunho..."
                  : pendingOperation === "finalizing"
                    ? "Finalizando passagem local..."
                    : "Salvando rascunho..."
                : isFinalized
                  ? "Registro completo local; edição comum bloqueada."
                  : !canEditDraft
                    ? "Rascunho de outra conta; consulta somente leitura."
                : isDirty
                  ? "Há alterações não salvas."
                  : draftId
                    ? `Versão ${draftVersion} salva.`
                    : "Preencha as etapas e salve quando desejar."}
            </p>
            {saveMessage ? (
              <p className="mt-1 text-xs font-medium text-emerald-800" role="status">
                {saveMessage}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {canSave ? (
            <button
              className="min-h-10 rounded-lg bg-[#172f58] px-3 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
              disabled={savePending}
              onClick={() => void saveDraft()}
              type="button"
            >
              {isLoadingDraft
                ? "Carregando..."
                : pendingOperation === "saving"
                  ? "Salvando..."
                  : "Salvar rascunho"}
            </button>
            ) : null}
            <button
              className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50"
              disabled={savePending}
              onClick={requestNewDraft}
              type="button"
            >
              Nova passagem
            </button>
          </div>
        </div>

        {saveError ? (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
            {saveError}
          </p>
        ) : null}

        {pendingOpen ? (
          <div
            aria-labelledby="discard-passage-title"
            className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3"
            role="alertdialog"
          >
            <p className="text-sm font-semibold text-amber-950" id="discard-passage-title">
              Há alterações não salvas. Elas serão descartadas se você abrir
              outro rascunho.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700"
                onClick={() => setPendingOpen(null)}
                type="button"
              >
                Continuar editando
              </button>
              <button
                className="min-h-10 rounded-lg bg-amber-800 px-3 text-xs font-bold text-white"
                onClick={() => void discardAndContinue()}
                type="button"
              >
                {pendingOpen.kind === "new"
                  ? "Descartar e iniciar novo rascunho"
                  : "Descartar e abrir o rascunho"}
              </button>
            </div>
          </div>
        ) : null}

        <div className="mt-3 border-t border-slate-200 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-800">
              Passagens salvas ({drafts.length})
            </h3>
            <button
              className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50"
              disabled={draftListLoading}
              onClick={() => void refreshDrafts()}
              type="button"
            >
              Atualizar lista
            </button>
          </div>
          {draftListLoading ? (
            <p className="mt-2 text-xs text-slate-600" role="status">
              Consultando passagens salvas...
            </p>
          ) : draftListError ? (
            <p className="mt-2 text-xs text-red-800" role="alert">
              {draftListError}
            </p>
          ) : drafts.length === 0 ? (
            <p className="mt-2 text-xs text-slate-600">
              Ainda não há rascunhos persistidos para esta conta.
            </p>
          ) : (
            <ul className="mt-2 grid gap-2 sm:grid-cols-2">
              {drafts.map((draft) => (
                <li key={draft.id}>
                  <button
                    aria-current={draft.id === draftId ? "true" : undefined}
                    className="min-h-16 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-left hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50"
                    disabled={savePending}
                    onClick={() => requestOpenDraft(draft.id)}
                    type="button"
                  >
                    <span className="block text-xs font-bold text-slate-900">
                      {draft.startDate
                        ? `Serviço iniciado em ${formatDraftDate(draft.startDate)}`
                        : "Passagem sem data inicial"}
                      {draft.endDate
                        ? ` · até ${formatDraftDate(draft.endDate)}`
                        : ""}
                    </span>
                    <span className="mt-1 block text-[11px] text-slate-600">
                      {draft.canEdit ? "Rascunho editável" : "Somente leitura"} ·
                      Atualizado em {formatDraftTimestamp(draft.updatedAt)} ·
                      versão {draft.draftVersion}
                      {canReadAllDrafts && draft.ownerLabel
                        ? ` · ${draft.ownerLabel}`
                        : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <nav
        aria-label="Etapas da passagem de serviço"
        className="overflow-x-auto overscroll-x-contain border-b border-slate-200 px-4 py-3 sm:px-6"
        inert={savePending || isReadOnly}
      >
        <ol className="flex min-w-max items-center sm:w-full">
          {steps.map((step, index) => {
            const isCurrent = index === currentStep;
            const isComplete = index < highestUnlockedStep;
            const isAvailable =
              !isReadOnly && index <= highestUnlockedStep;

            return (
              <li
                className="flex min-w-34.5 items-center sm:min-w-0 sm:flex-1"
                key={step}
              >
                <button
                  aria-current={isCurrent ? "step" : undefined}
                  className={`flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-1 text-left text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b82029] sm:px-2 ${
                    isAvailable ? "cursor-pointer" : "cursor-not-allowed"
                  } ${
                    isCurrent
                      ? "text-[#a51e27]"
                      : isComplete
                        ? "text-emerald-800"
                        : "text-slate-600"
                  }`}
                  disabled={!isAvailable}
                  onClick={() =>
                    setDraftData((current) => ({
                      ...current,
                      currentStep: index,
                    }))
                  }
                  type="button"
                >
                  <span
                    className={`grid size-7 shrink-0 place-items-center rounded-full text-[11px] font-bold ${
                      isCurrent
                        ? "bg-[#b82029] text-white"
                        : isComplete
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {isComplete ? "✓" : index + 1}
                  </span>
                  <span className="whitespace-nowrap">{step}</span>
                </button>
                {index < steps.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className={`mx-2 h-px min-w-3 flex-1 ${
                      index < highestUnlockedStep
                        ? "bg-emerald-300"
                        : "bg-slate-200"
                    }`}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
      </nav>

      <div
        aria-busy={savePending}
        className="p-4 sm:p-6 lg:p-7"
        inert={savePending || isReadOnly}
      >
        <section
          aria-labelledby="general-step-title"
          hidden={currentStep !== 0}
        >
          <div className="mb-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#b31e27]">
              Etapa 1 de 5
            </p>
            <h2
              className="mt-1 text-lg font-bold text-[#252126]"
              id="general-step-title"
            >
              Identificação do serviço
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Informe as datas, horários e participantes do serviço.
            </p>
          </div>
          <GeneralDataForm
            key={`general-${formRevision}`}
            allowRosterSuggestions={!draftId}
            initialValue={draftData.generalData}
            onChange={handleGeneralDataEdit}
            onContinue={handleGeneralDataContinue}
            onDraftChange={handleGeneralDraftChange}
          />
        </section>

        <section
          aria-labelledby="vehicle-step-title"
          hidden={currentStep !== 1}
        >
          <div className="mb-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#b31e27]">
              Etapa 2 de 5
            </p>
            <h2
              className="mt-1 text-lg font-bold text-[#252126]"
              id="vehicle-step-title"
            >
              Controle de viaturas
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Registre a situação, os hodômetros, o tanque e as observações de
              cada viatura.
            </p>
          </div>
          <VehicleDataForm
            key={`vehicles-${formRevision}`}
            initialValue={draftData.vehicleData}
            onBack={() =>
              setDraftData((current) => ({ ...current, currentStep: 0 }))
            }
            onContinue={handleVehicleContinue}
            onDraftChange={handleVehicleDraftChange}
            onEdit={handleVehicleEdit}
          />
        </section>

        <section
          aria-labelledby="fueling-step-title"
          hidden={currentStep !== 2}
        >
          <div className="mb-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#b31e27]">
              Etapa 3 de 5
            </p>
            <h2
              className="mt-1 text-lg font-bold text-[#252126]"
              id="fueling-step-title"
            >
              Abastecimentos
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Registre zero ou mais abastecimentos realizados durante o
              serviço.
            </p>
          </div>
          <FuelingDataForm
            key={`fuelings-${formRevision}`}
            initialValue={draftData.fuelings}
            onBack={() =>
              setDraftData((current) => ({ ...current, currentStep: 1 }))
            }
            onContinue={handleFuelingsContinue}
            onDraftChange={handleFuelingDraftChange}
            onEdit={handleFuelingEdit}
            servicePeriod={highestUnlockedStep >= 1 ? generalData : null}
            vehicleData={vehicleData}
          />
        </section>

        <section
          aria-labelledby="alterations-step-title"
          hidden={currentStep !== 3}
        >
          <div className="mb-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#b31e27]">
              Etapa 4 de 5
            </p>
            <h2
              className="mt-1 text-lg font-bold text-[#252126]"
              id="alterations-step-title"
            >
              Alterações do serviço
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Registre ocorrências, confirme ausência de alterações e anote
              providências por setor.
            </p>
          </div>
          <AlterationsDataForm
            key={`alterations-${formRevision}`}
            initialValue={draftData.alterations}
            onBack={() =>
              setDraftData((current) => ({ ...current, currentStep: 2 }))
            }
            onContinue={handleAlterationsContinue}
            onDraftChange={handleAlterationsDraftChange}
            onEdit={handleAlterationEdit}
          />
        </section>

        <section
          aria-labelledby="review-step-title"
          hidden={currentStep !== 4}
        >
          <div className="mb-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#b31e27]">
              Etapa 5 de 5
            </p>
            <h2
              className="mt-1 text-lg font-bold text-[#252126]"
              id="review-step-title"
            >
              Conferência da passagem
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Revise os dados e finalize somente depois de salvar o rascunho.
            </p>
          </div>
          <PassageReview
            actionsBySector={actionsBySector}
            canFinalize={
              Boolean(draftId) &&
              !isDirty &&
              !savePending &&
              !isReadOnly
            }
            canEdit={canEditDraft && !isFinalized && !requestedDraftLoading}
            currentFueling={draftData.fuelings.current}
            currentOccurrence={draftData.alterations.current}
            fuelings={fuelings}
            generalData={highestUnlockedStep >= 1 ? generalData : null}
            isFinalized={isFinalized}
            isFinalizing={pendingOperation === "finalizing"}
            onFinalize={() => void finalizeDraft()}
            occurrences={occurrences}
            onEditStep={(step) =>
              setDraftData((current) => ({ ...current, currentStep: step }))
            }
            vehicleData={vehicleData}
          />
        </section>
      </div>
    </div>
  );
}

function createInitialPassageDraftData(): ServicePassageDraftData {
  return {
    schemaVersion: 1,
    currentStep: 0,
    highestUnlockedStep: 0,
    generalData: createInitialGeneralData(),
    vehicleData: createInitialVehicleData(),
    fuelings: createInitialFuelingData(),
    alterations: createInitialAlterationsData(),
  };
}

function isServicePassageDraftSummary(
  value: unknown,
): value is ServicePassageDraftSummary {
  return isRecord(value) && hasServicePassageDraftSummaryFields(value);
}

function isServicePassageDraft(
  value: unknown,
): value is ServicePassageDraft {
  if (
    !isRecord(value) ||
    !hasServicePassageDraftSummaryFields(value) ||
    !isRecord(value.data)
  ) {
    return false;
  }
  try {
    parseServicePassageDraftData(value.data);
    return true;
  } catch {
    return false;
  }
}

function hasServicePassageDraftSummaryFields(
  value: Record<string, unknown>,
): boolean {
  return (
    typeof value.id === "string" &&
    (value.status === "draft" || value.status === "finalized") &&
    typeof value.canEdit === "boolean" &&
    Number.isInteger(value.draftVersion) &&
    Number(value.draftVersion) >= 1 &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    (typeof value.finalizedAt === "string" || value.finalizedAt === null) &&
    (typeof value.servicePassageId === "string" ||
      value.servicePassageId === null) &&
    (value.startDate === null || typeof value.startDate === "string") &&
    (value.endDate === null || typeof value.endDate === "string") &&
    (value.ownerLabel === null || typeof value.ownerLabel === "string")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readError(value: unknown) {
  return isRecord(value) && typeof value.error === "string"
    ? value.error
    : "Não foi possível concluir a operação de rascunho.";
}

async function fetchPassageDraftSummaries(): Promise<
  ServicePassageDraftSummary[]
> {
  const response = await fetch("/api/service-passages/drafts", {
    cache: "no-store",
  });
  const payload: unknown = await response.json();
  if (!response.ok) throw new Error(readError(payload));
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.data) ||
    !payload.data.every(isServicePassageDraftSummary)
  ) {
    throw new Error("A API retornou uma lista de rascunhos inválida.");
  }
  return payload.data;
}

async function fetchServicePassageDraft(
  id: string,
): Promise<ServicePassageDraft> {
  const response = await fetch(
    `/api/service-passages/drafts/${encodeURIComponent(id)}`,
    { cache: "no-store" },
  );
  const payload: unknown = await response.json();
  if (!response.ok) throw new Error(readError(payload));
  if (!isRecord(payload) || !isServicePassageDraft(payload.data)) {
    throw new Error("O rascunho recuperado não corresponde ao contrato salvo.");
  }
  return payload.data;
}

function formatDraftDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function formatDraftTimestamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "data inválida";
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}
