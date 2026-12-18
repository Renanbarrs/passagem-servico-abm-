"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import ParticipantSearch from "@/components/participant-search";
import ScheduleGenerator from "@/components/duty-rosters/schedule-generator";
import ContinuitySimulation from "@/components/duty-rosters/continuity-simulation";
import SavedGenerations from "@/components/duty-rosters/saved-generations";
import { LocalStorageDutyRosterRepository } from "@/lib/duty-rosters/repository";
import type { DutyRoster } from "@/lib/duty-rosters/types";
import { isUsableSimulationResult, type SimulationResult } from "@/lib/duty-rosters/simulation";
import { validateDutyRosterParticipants } from "@/lib/duty-rosters/rules";
import { usePersonnelOptions } from "@/lib/personnel/use-personnel-options";
import { authClient } from "@/lib/auth-client";
import {
  hasPortalPermission,
  portalPermissions,
  portalRoleLabel,
} from "@/lib/auth/permissions";

type RosterDraft = Omit<DutyRoster, "date" | "updatedAt">;

const repository = new LocalStorageDutyRosterRepository();
const emptyDraft: RosterDraft = {
  officerName: "",
  officerId: null,
  officerFullName: null,
  officerRank: null,
  officerCategory: null,
  auxiliaryName: "",
  auxiliaryId: null,
  auxiliaryFullName: null,
  auxiliaryRank: null,
  auxiliaryCategory: null,
  driverName: "",
  driverId: null,
  driverFullName: null,
  driverRank: null,
  driverCategory: null,
  notes: "",
};
const weekDays = [
  "Seg",
  "Ter",
  "Qua",
  "Qui",
  "Sex",
  "Sáb",
  "Dom",
];

export default function DutyRosterWorkspace() {
  const [rosters, setRosters] = useState<DutyRoster[]>([]);
  const [selectedDate, setSelectedDate] = useState("");
  const [todayDate, setTodayDate] = useState("");
  const [monthDate, setMonthDate] = useState(() => {
    return new Date(2000, 0, 1);
  });
  const [draft, setDraft] = useState<RosterDraft>(emptyDraft);
  const [isEditing, setIsEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [simulationResult, setSimulationResult] =
    useState<SimulationResult | null>(null);
  const [savedRevision, setSavedRevision] = useState(0);
  const { data: session } = authClient.useSession();
  const canGenerateRoster = hasPortalPermission(
    session?.user.role,
    portalPermissions.dutyRoster.generate,
  );
  const canManageManualRoster = hasPortalPermission(
    session?.user.role,
    portalPermissions.dutyRoster.manageManual,
  );
  const officers = usePersonnelOptions({
    date: selectedDate,
    category: "officer",
    availableOnDate: true,
  });
  const auxiliaries = usePersonnelOptions({
    date: selectedDate,
    eligibility: "auxiliary",
    availableOnDate: true,
  });
  const drivers = usePersonnelOptions({
    date: selectedDate,
    eligibility: "driver",
    availableOnDate: true,
  });

  useEffect(() => {
    let active = true;
    repository
      .list()
      .then((items) => {
        if (active) setRosters(items);
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Não foi possível carregar as escalas locais.",
          );
        }
      })
      .finally(() => {
        if (active) {
          const today = new Date();
          const todayValue = formatDateInput(today);
          setSelectedDate(todayValue);
          setTodayDate(todayValue);
          setMonthDate(new Date(today.getFullYear(), today.getMonth(), 1));
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const selectedRoster = rosters.find(
    (roster) => roster.date === selectedDate,
  );
  const calendarDays = useMemo(
    () => getCalendarDays(monthDate),
    [monthDate],
  );
  const selectSimulationDate = useCallback((date: string) => {
    const [year, month] = date.split("-").map(Number);
    setMonthDate(new Date(year, month - 1, 1));
    setSelectedDate(date);
    setIsEditing(false);
    setDraft({ ...emptyDraft });
  }, []);
  const simulationDays = simulationResult && isUsableSimulationResult(simulationResult)
    ? simulationResult.days
    : [];
  const selectedSimulationDay = simulationDays.find(
    (day) => day.date === selectedDate,
  );
  const refreshSavedGenerations = useCallback(() => {
    setSavedRevision((revision) => revision + 1);
  }, []);

  function chooseDate(date: string) {
    const [year, month] = date.split("-").map(Number);
    const selectedMonth = new Date(year, month - 1, 1);
    if (
      selectedMonth.getMonth() !== monthDate.getMonth() ||
      selectedMonth.getFullYear() !== monthDate.getFullYear()
    ) {
      setMonthDate(selectedMonth);
    }
    setSelectedDate(date);
    setIsEditing(false);
    setDraft(emptyDraft);
    setError("");
    setFeedback("");
  }

  function changeMonth(direction: -1 | 1) {
    const nextMonth = new Date(
      monthDate.getFullYear(),
      monthDate.getMonth() + direction,
      1,
    );
    setMonthDate(nextMonth);
    chooseDate(formatDateInput(nextMonth));
  }

  function beginEditing() {
    if (!canManageManualRoster) return;
    setDraft(
      selectedRoster
        ? {
            officerName: selectedRoster.officerName,
            officerId: selectedRoster.officerId ?? null,
            officerFullName: selectedRoster.officerFullName ?? null,
            officerRank: selectedRoster.officerRank ?? null,
            officerCategory: selectedRoster.officerCategory ?? null,
            auxiliaryName: selectedRoster.auxiliaryName,
            auxiliaryId: selectedRoster.auxiliaryId ?? null,
            auxiliaryFullName: selectedRoster.auxiliaryFullName ?? null,
            auxiliaryRank: selectedRoster.auxiliaryRank ?? null,
            auxiliaryCategory: selectedRoster.auxiliaryCategory ?? null,
            driverName: selectedRoster.driverName,
            driverId: selectedRoster.driverId ?? null,
            driverFullName: selectedRoster.driverFullName ?? null,
            driverRank: selectedRoster.driverRank ?? null,
            driverCategory: selectedRoster.driverCategory ?? null,
            notes: selectedRoster.notes,
          }
        : { ...emptyDraft },
    );
    setIsEditing(true);
    setError("");
    setFeedback("");
  }

  async function saveRoster() {
    if (!canManageManualRoster) return;
    const participantError = validateDutyRosterParticipants(draft);
    if (participantError) {
      setError(participantError);
      setFeedback("");
      return;
    }
    const hasAssignment = [
      draft.officerName,
      draft.auxiliaryName,
      draft.driverName,
      draft.notes,
    ].some((value) => value.trim());

    if (!hasAssignment) {
      setError(
        "Preencha ao menos uma designação ou observação antes de salvar.",
      );
      setFeedback("");
      return;
    }

    const participants = [
      {
        label: "Oficial de Dia",
        name: draft.officerName,
        id: draft.officerId,
        oldName: selectedRoster?.officerName,
        oldId: selectedRoster?.officerId ?? null,
        options: officers,
      },
      {
        label: "Auxiliar de Dia",
        name: draft.auxiliaryName,
        id: draft.auxiliaryId,
        oldName: selectedRoster?.auxiliaryName,
        oldId: selectedRoster?.auxiliaryId ?? null,
        options: auxiliaries,
      },
      {
        label: "Condutor",
        name: draft.driverName,
        id: draft.driverId,
        oldName: selectedRoster?.driverName,
        oldId: selectedRoster?.driverId ?? null,
        options: drivers,
      },
    ];
    for (const participant of participants) {
      const retainedLegacySnapshot =
        Boolean(selectedRoster) &&
        !participant.id &&
        !participant.oldId &&
        participant.name === participant.oldName;
      if (participant.name && !participant.id && !retainedLegacySnapshot) {
        setError(`Selecione ${participant.label} no cadastro central; nomes digitados não são aceitos em novas designações.`);
        setFeedback("");
        return;
      }
      if (
        participant.id &&
        (participant.options.loading || participant.options.error)
      ) {
        setError(`Não foi possível validar ${participant.label} no cadastro central. Verifique a conexão com o banco.`);
        setFeedback("");
        return;
      }
      if (
        participant.id &&
        !participant.options.options.some(({ id }) => id === participant.id)
      ) {
        setError(`${participant.label} não está elegível ou disponível para a data selecionada.`);
        setFeedback("");
        return;
      }
    }

    const roster: DutyRoster = {
      date: selectedDate,
      officerName: draft.officerName.trim(),
      officerId: draft.officerId,
      officerFullName: draft.officerFullName,
      officerRank: draft.officerRank,
      officerCategory: draft.officerCategory,
      auxiliaryName: draft.auxiliaryName.trim(),
      auxiliaryId: draft.auxiliaryId,
      auxiliaryFullName: draft.auxiliaryFullName,
      auxiliaryRank: draft.auxiliaryRank,
      auxiliaryCategory: draft.auxiliaryCategory,
      driverName: draft.driverName.trim(),
      driverId: draft.driverId,
      driverFullName: draft.driverFullName,
      driverRank: draft.driverRank,
      driverCategory: draft.driverCategory,
      notes: draft.notes.trim(),
      updatedAt: new Date().toISOString(),
    };
    setSaving(true);
    setError("");

    try {
      await repository.save(roster);
      setRosters((current) => [
        ...current.filter((item) => item.date !== selectedDate),
        roster,
      ]);
      setIsEditing(false);
      setFeedback("Designação salva somente neste navegador.");
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível salvar a designação.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function removeRoster() {
    if (!canManageManualRoster) return;
    setSaving(true);
    setError("");
    setFeedback("");

    try {
      await repository.remove(selectedDate);
      setRosters((current) =>
        current.filter((roster) => roster.date !== selectedDate),
      );
      setDraft({ ...emptyDraft });
      setIsEditing(false);
      setFeedback("Designação removida deste navegador.");
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível remover a designação.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:p-5">
        <p className="text-sm font-bold text-amber-950">
          Conta autenticada: {session?.user.name ?? "validando"} ·{" "}
          {portalRoleLabel(session?.user.role)}
        </p>
        <p className="mt-1 text-sm leading-6 text-amber-900">
          Designações manuais ficam no localStorage deste navegador e só podem
          ser alteradas pelo Administrador nesta interface. Esse bloqueio não
          substitui autorização no servidor; gerações salvas são rascunhos
          fictícios no PostgreSQL local, sem publicação ou contabilização
          oficial.
        </p>
      </section>

      {error ? <Message kind="error">{error}</Message> : null}
      {feedback ? <Message kind="success">{feedback}</Message> : null}

      {canGenerateRoster ? (
        <>
          <ContinuitySimulation onSaved={refreshSavedGenerations} />
          <ScheduleGenerator
            onResult={setSimulationResult}
            onSelectDate={selectSimulationDate}
            onSaved={refreshSavedGenerations}
          />
        </>
      ) : (
        <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
          Sua conta tem permissão de consulta. Geração e revisão ficam
          disponíveis para os perfis autorizados.
        </p>
      )}

      <SavedGenerations revision={savedRevision} />

      {loading ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
          Carregando designações locais...
        </p>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)]">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <button
                aria-label="Mês anterior"
                className="grid size-10 place-items-center rounded-lg border border-slate-300 text-lg text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                onClick={() => changeMonth(-1)}
                type="button"
              >
                ‹
              </button>
              <h2
                className="text-center text-base font-bold capitalize text-[#17233a] sm:text-lg"
                aria-live="polite"
              >
                {formatMonth(monthDate)}
              </h2>
              <button
                aria-label="Próximo mês"
                className="grid size-10 place-items-center rounded-lg border border-slate-300 text-lg text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                onClick={() => changeMonth(1)}
                type="button"
              >
                ›
              </button>
            </div>

            <div
              aria-label={`Calendário de ${formatMonth(monthDate)}`}
              className="grid grid-cols-7 gap-1"
            >
              {weekDays.map((day) => (
                <div
                  className="py-2 text-center text-[10px] font-bold uppercase text-slate-500 sm:text-xs"
                  key={day}
                >
                  {day}
                </div>
              ))}
              {calendarDays.map((date) => {
                const dateValue = formatDateInput(date);
                const isCurrentMonth =
                  date.getMonth() === monthDate.getMonth();
                const isSelected = dateValue === selectedDate;
                const isToday = dateValue === todayDate;
                const hasRoster = rosters.some(
                  (roster) => roster.date === dateValue,
                ) || Boolean(
                  simulationDays.some((day) => day.date === dateValue),
                );

                return (
                  <button
                    aria-current={isToday ? "date" : undefined}
                    aria-label={`${date.getDate()} de ${formatMonth(date)}${
                      hasRoster ? ", com designação ou simulação" : ""
                    }`}
                    aria-pressed={isSelected}
                    className={`relative grid min-h-11 place-items-center rounded-lg text-sm font-semibold transition focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 ${
                      isSelected
                        ? "bg-[#172f58] text-white"
                        : isCurrentMonth
                          ? "text-slate-800 hover:bg-blue-50"
                          : "text-slate-400 hover:bg-slate-50"
                    } ${isToday && !isSelected ? "ring-1 ring-[#356cf0]" : ""}`}
                    key={dateValue}
                    onClick={() => chooseDate(dateValue)}
                    type="button"
                  >
                    {date.getDate()}
                    {hasRoster ? (
                      <span
                        aria-hidden="true"
                        className={`absolute bottom-1 size-1 rounded-full ${
                          isSelected ? "bg-white" : "bg-[#356cf0]"
                        }`}
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
            <div className="mt-4 flex items-center gap-2 text-xs text-slate-600">
              <span
                aria-hidden="true"
                className="size-2 rounded-full bg-[#356cf0]"
              />
              Data com designação manual ou resultado experimental
            </div>
          </section>

          <section
            aria-labelledby="selected-roster-title"
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#356cf0]">
                  Designação diária
                </p>
                <h2
                  className="mt-1 text-lg font-bold text-[#17233a]"
                  id="selected-roster-title"
                >
                  {formatDate(selectedDate)}
                </h2>
              </div>
              {canManageManualRoster && !isEditing ? (
                <button
                  className="min-h-10 rounded-lg bg-[#356cf0] px-3 text-xs font-bold text-white hover:bg-[#245bde] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                  onClick={beginEditing}
                  type="button"
                >
                  {selectedRoster ? "Editar designação" : "Cadastrar designação"}
                </button>
              ) : null}
            </div>

            {isEditing && canManageManualRoster ? (
              <RosterEditor
                draft={draft}
                onChange={setDraft}
                onCancel={() => setIsEditing(false)}
                onRemove={removeRoster}
                onSave={saveRoster}
                saving={saving}
                hasExistingRoster={Boolean(selectedRoster)}
                selectedDate={selectedDate}
                optionLists={{ officers, auxiliaries, drivers }}
              />
            ) : selectedRoster ? (
              <RosterDetails roster={selectedRoster} />
            ) : (
              <div className="mt-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center">
                <p className="text-sm font-semibold text-slate-700">
                  Nenhuma designação cadastrada para esta data.
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  {canManageManualRoster
                    ? "Use “Cadastrar designação” para adicionar os dados fictícios."
                    : "Se necessário, informe os participantes manualmente na Passagem de Serviço."}
                </p>
              </div>
            )}
            {selectedSimulationDay ? (
              <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-4">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-blue-800">
                  Resultado experimental do motor Python
                </p>
                <p className="mt-2 text-sm font-semibold text-slate-800">
                  Auxiliar: {selectedSimulationDay.auxiliary.name} ·{" "}
                  {selectedSimulationDay.auxiliary.rank}
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-800">
                  Condutor: {selectedSimulationDay.driver.name} ·{" "}
                  {selectedSimulationDay.driver.rank}
                </p>
                <p className="mt-2 text-xs text-blue-900">
                  Simulação local não persistida; não representa serviço
                  executado nem escala publicada.
                </p>
              </div>
            ) : null}
          </section>
        </div>
      )}
    </div>
  );
}

function RosterEditor({
  draft,
  hasExistingRoster,
  optionLists,
  selectedDate,
  onCancel,
  onChange,
  onRemove,
  onSave,
  saving,
}: {
  draft: RosterDraft;
  hasExistingRoster: boolean;
  selectedDate: string;
  optionLists: {
    officers: ReturnType<typeof usePersonnelOptions>;
    auxiliaries: ReturnType<typeof usePersonnelOptions>;
    drivers: ReturnType<typeof usePersonnelOptions>;
  };
  onCancel: () => void;
  onChange: (draft: RosterDraft) => void;
  onRemove: () => void;
  onSave: () => void;
  saving: boolean;
}) {
  return (
    <div className="mt-5 space-y-4">
      <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs leading-5 text-blue-950">
        Selecione participantes ativos e elegíveis no cadastro central para {selectedDate}. Registros antigos permanecem como snapshots sem vínculo automático.
      </p>
      <ParticipantSearch
        hint="Somente Oficiais ativos e disponíveis na data."
        id="roster-officer"
        label="Oficial de Dia"
        onChange={(officerName, officerId, selected) =>
          onChange({
            ...draft,
            officerName,
            officerId,
            officerFullName: selected?.fullName ?? null,
            officerRank: selected?.rank ?? null,
            officerCategory: selected?.category ?? null,
          })
        }
        options={optionLists.officers.options}
        selectedId={draft.officerId}
        selectionRequired
        value={draft.officerName}
      />
      <ParticipantSearch
        hint="Militares com habilitação válida para Auxiliar e disponíveis na data."
        id="roster-auxiliary"
        label="Auxiliar de Dia"
        onChange={(auxiliaryName, auxiliaryId, selected) =>
          onChange({
            ...draft,
            auxiliaryName,
            auxiliaryId,
            auxiliaryFullName: selected?.fullName ?? null,
            auxiliaryRank: selected?.rank ?? null,
            auxiliaryCategory: selected?.category ?? null,
          })
        }
        options={optionLists.auxiliaries.options}
        selectedId={draft.auxiliaryId}
        selectionRequired
        value={draft.auxiliaryName}
      />
      <ParticipantSearch
        hint="Militares com habilitação válida para Condutor e disponíveis na data."
        id="roster-driver"
        label="Condutor"
        onChange={(driverName, driverId, selected) =>
          onChange({
            ...draft,
            driverName,
            driverId,
            driverFullName: selected?.fullName ?? null,
            driverRank: selected?.rank ?? null,
            driverCategory: selected?.category ?? null,
          })
        }
        options={optionLists.drivers.options}
        selectedId={draft.driverId}
        selectionRequired
        value={draft.driverName}
      />
      {Object.values(optionLists).some(({ error }) => error) ? (
        <p className="text-xs font-medium text-red-700" role="alert">
          Não foi possível consultar o cadastro central. A lista vazia não significa que não existam militares; verifique a conexão com o banco.
        </p>
      ) : Object.values(optionLists).some(({ loading }) => loading) ? (
        <p className="text-xs text-slate-600" role="status">
          Consultando militares elegíveis...
        </p>
      ) : null}
      <label className="block text-xs font-semibold text-slate-700">
        Observações
        <textarea
          className="mt-1.5 min-h-24 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
          onChange={(event) =>
            onChange({ ...draft, notes: event.target.value })
          }
          value={draft.notes}
        />
      </label>
      <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
        {hasExistingRoster ? (
          <button
            className="mr-auto min-h-10 rounded-lg px-3 text-xs font-semibold text-red-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500 disabled:opacity-60"
            disabled={saving}
            onClick={onRemove}
            type="button"
          >
            Limpar designação
          </button>
        ) : null}
        <button
          className="min-h-10 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
          onClick={onCancel}
          type="button"
        >
          Cancelar
        </button>
        <button
          className="min-h-10 rounded-lg bg-[#356cf0] px-4 text-xs font-bold text-white hover:bg-[#245bde] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={saving}
          onClick={onSave}
          type="button"
        >
          Salvar
        </button>
      </div>
    </div>
  );
}

function RosterDetails({ roster }: { roster: DutyRoster }) {
  const details = [
    ["Oficial de Dia", roster.officerName, roster.officerId, roster.officerFullName, roster.officerRank, roster.officerCategory],
    ["Auxiliar de Dia", roster.auxiliaryName, roster.auxiliaryId, roster.auxiliaryFullName, roster.auxiliaryRank, roster.auxiliaryCategory],
    ["Condutor", roster.driverName, roster.driverId, roster.driverFullName, roster.driverRank, roster.driverCategory],
  ];

  return (
    <dl className="mt-5 divide-y divide-slate-100">
      {details.map(([label, value, id, fullName, rank, category]) => (
        <div className="grid gap-1 py-3 sm:grid-cols-[140px_1fr]" key={label}>
          <dt className="text-xs font-semibold text-slate-500">{label}</dt>
          <dd className="text-sm font-medium text-slate-900">
            {value || "Não designado"}
            {id ? (
              <span className="mt-1 block text-xs font-normal text-slate-500">
                {rank} · {category === "officer" ? "Oficial" : "Praça"} · {fullName}
              </span>
            ) : value ? (
              <span className="mt-1 block text-xs font-normal text-amber-800">
                Snapshot local antigo, sem vínculo ao cadastro central.
              </span>
            ) : null}
          </dd>
        </div>
      ))}
      {roster.notes ? (
        <div className="grid gap-1 py-3 sm:grid-cols-[140px_1fr]">
          <dt className="text-xs font-semibold text-slate-500">Observações</dt>
          <dd className="whitespace-pre-line text-sm text-slate-800">
            {roster.notes}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

function Message({
  children,
  kind,
}: {
  children: string;
  kind: "error" | "success";
}) {
  return (
    <p
      className={`rounded-xl border px-4 py-3 text-sm ${
        kind === "error"
          ? "border-red-200 bg-red-50 text-red-900"
          : "border-emerald-200 bg-emerald-50 text-emerald-900"
      }`}
      role={kind === "error" ? "alert" : "status"}
    >
      {children}
    </p>
  );
}

function getCalendarDays(monthDate: Date) {
  const firstDay = new Date(
    monthDate.getFullYear(),
    monthDate.getMonth(),
    1,
  );
  const mondayOffset = (firstDay.getDay() + 6) % 7;
  const start = new Date(firstDay);
  start.setDate(firstDay.getDate() - mondayOffset);

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return date;
  });
}

function formatDateInput(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return "Data inválida";

  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(new Date(year, month - 1, day));
}

function formatMonth(date: Date) {
  return new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
  }).format(date);
}
