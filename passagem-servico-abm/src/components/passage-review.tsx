"use client";

import { useState, type ReactNode } from "react";
import {
  type ActionsBySector,
  type Occurrence,
  type OccurrenceDraft,
} from "@/components/alterations-data-form";
import type {
  FuelingDraft,
  ValidatedFueling,
} from "@/components/fueling-data-form";
import type { GeneralData } from "@/components/general-data-form";
import type {
  VehicleData,
  VehicleId,
} from "@/components/vehicle-data-form";
import {
  isValidDateInput,
  parseNonNegativeSafeInteger,
} from "@/lib/passage/validation";
import { getPassageFinalizationWarnings } from "@/lib/passage/finalization-validation";

type PassageReviewProps = {
  generalData: GeneralData | null;
  vehicleData: Record<VehicleId, VehicleData>;
  fuelings: ValidatedFueling[];
  currentFueling: FuelingDraft;
  occurrences: Occurrence[];
  currentOccurrence: OccurrenceDraft;
  actionsBySector: ActionsBySector;
  onEditStep: (step: number) => void;
  onFinalize: () => void;
  isFinalized: boolean;
  canEdit: boolean;
  canFinalize: boolean;
  isFinalizing: boolean;
};

const vehicles: {
  id: VehicleId;
  model: string;
  fuel: string;
}[] = [
  { id: "APS-112", model: "Ford Ka", fuel: "Gasolina" },
  { id: "AR-99", model: "Mitsubishi L200 Triton", fuel: "Diesel S10" },
];

function display(value: string | number | null | undefined) {
  return value === null || value === undefined || value === ""
    ? "Não informado"
    : String(value);
}

function formatDate(value: string) {
  if (!value) return "Não informado";
  if (!isValidDateInput(value)) return "Data inválida";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value);
}

function getVehicleDistance(vehicle: VehicleData) {
  const initial = parseNonNegativeSafeInteger(vehicle.initialOdometer);
  const final = parseNonNegativeSafeInteger(vehicle.finalOdometer);
  return initial !== null && final !== null && final >= initial
    ? final - initial
    : null;
}

function ReviewSection({
  title,
  onEdit,
  canEdit,
  children,
}: {
  title: string;
  onEdit: () => void;
  canEdit: boolean;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <h3 className="text-base font-bold text-[#252126]">{title}</h3>
        {canEdit ? (
          <button
            className="min-h-10 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b82029]"
            onClick={onEdit}
            type="button"
          >
            Editar
          </button>
        ) : null}
      </div>
      <div className="pt-4">{children}</div>
    </section>
  );
}

function DetailList({ items }: { items: [string, string][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs font-medium text-slate-500">{label}</dt>
          <dd className="mt-0.5 whitespace-pre-wrap text-sm font-semibold text-slate-800">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function PassageReview({
  generalData,
  vehicleData,
  fuelings,
  currentFueling,
  occurrences,
  currentOccurrence,
  actionsBySector,
  onEditStep,
  onFinalize,
  isFinalized,
  canEdit,
  canFinalize,
  isFinalizing,
}: PassageReviewProps) {
  const [confirmingFinalize, setConfirmingFinalize] = useState(false);
  const warnings = getPassageFinalizationWarnings({
    generalData,
    vehicleData,
    fuelings,
    currentFueling,
    occurrences,
    currentOccurrence,
  });
  const completed = warnings.length === 0;
  const allActions = Object.entries(actionsBySector).filter(([, value]) =>
    value.trim(),
  );
  const noChange = occurrences.some((occurrence) => occurrence.isNoChange);
  const totalLiters = fuelings.reduce(
    (total, fueling) => total + fueling.liters,
    0,
  );
  const totalAmount = fuelings.reduce(
    (total, fueling) => total + fueling.amount,
    0,
  );

  return (
    <div className="space-y-5">
      {isFinalized ? (
        <div
          className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-4 text-emerald-950"
          role="status"
        >
          <h3 className="font-bold">Passagem finalizada no ambiente local</h3>
          <p className="mt-1 text-sm leading-6">
            O registro completo foi salvo no PostgreSQL local e a edição comum
            está bloqueada. Isto não é uma finalização institucional. Correções
            administrativas auditadas ainda não estão disponíveis.
          </p>
        </div>
      ) : null}
      {!isFinalized && !canEdit ? (
        <p
          className="rounded-2xl border border-blue-200 bg-blue-50 px-4 py-4 text-sm text-blue-950"
          role="status"
        >
          Este rascunho pertence a outra conta. A consulta é somente leitura.
        </p>
      ) : null}

      <div
        className={`rounded-2xl border px-4 py-4 ${
          completed
            ? "border-emerald-200 bg-emerald-50 text-emerald-950"
            : "border-amber-200 bg-amber-50 text-amber-950"
        }`}
        role={completed ? "status" : "alert"}
      >
        <h3 className="font-bold">
          {completed
            ? "Conferência pronta"
            : "Há itens para revisar antes de finalizar"}
        </h3>
        {completed ? (
          <p className="mt-1 text-sm leading-6">
            As etapas obrigatórias foram preenchidas. Revise o resumo abaixo.
            {isFinalized
              ? " O rascunho foi convertido em registro completo local."
              : " Salve o rascunho antes de confirmar a finalização local."}
          </p>
        ) : (
          <ul className="mt-2 list-inside list-disc space-y-1 text-sm">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
      </div>

      <ReviewSection
        canEdit={canEdit}
        title="Dados gerais"
        onEdit={() => onEditStep(0)}
      >
        <DetailList
          items={[
            [
              "Período",
              generalData
                ? `${formatDate(generalData.startDate)} ${generalData.startTime} até ${formatDate(generalData.endDate)} ${generalData.endTime}`
                : "Não validado",
            ],
            [
              "Oficial de Dia",
              participantSnapshot(
                generalData?.officerName,
                generalData?.officerId,
                generalData?.officerRank,
                generalData?.officerCategory,
                generalData?.officerFullName,
                generalData?.officerSource,
              ),
            ],
            [
              "Auxiliar de Dia",
              participantSnapshot(
                generalData?.auxiliaryName,
                generalData?.auxiliaryId,
                generalData?.auxiliaryRank,
                generalData?.auxiliaryCategory,
                generalData?.auxiliaryFullName,
              ),
            ],
            [
              "Condutor",
              participantSnapshot(
                generalData?.driverName,
                generalData?.driverId,
                generalData?.driverRank,
                generalData?.driverCategory,
                generalData?.driverFullName,
              ),
            ],
          ]}
        />
      </ReviewSection>

      <ReviewSection
        canEdit={canEdit}
        title="Viaturas"
        onEdit={() => onEditStep(1)}
      >
        <div className="space-y-4">
          {vehicles.map(({ id, model, fuel }) => {
            const vehicle = vehicleData[id];
            const distance = getVehicleDistance(vehicle);
            return (
              <div
                className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                key={id}
              >
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="font-bold text-slate-900">
                    {id} · {model}
                  </h4>
                  <span className="text-xs text-slate-500">{fuel}</span>
                </div>
                <DetailList
                  items={[
                    ["Situação", vehicle.status],
                    ["Hodômetro inicial", vehicle.initialOdometer ? `${vehicle.initialOdometer} km` : "Não informado"],
                    ["Hodômetro final", vehicle.finalOdometer ? `${vehicle.finalOdometer} km` : "Não informado"],
                    ["Distância", distance === null ? "Não calculada" : `${distance.toLocaleString("pt-BR")} km`],
                    ["Nível do tanque", display(vehicle.tankLevel)],
                    ["Observações", display(vehicle.notes.trim())],
                  ]}
                />
              </div>
            );
          })}
        </div>
      </ReviewSection>

      <ReviewSection
        canEdit={canEdit}
        title="Abastecimentos"
        onEdit={() => onEditStep(2)}
      >
        {fuelings.length === 0 ? (
          <p className="text-sm text-slate-600">
            Nenhum abastecimento informado, conforme permitido.
          </p>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap gap-2">
              <span className="rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900">
                {fuelings.length} lançamento(s)
              </span>
              <span className="rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900">
                Volume total: {totalLiters.toLocaleString("pt-BR")} L
              </span>
              <span className="rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900">
                Valor total: {formatCurrency(totalAmount)}
              </span>
            </div>
            <div className="space-y-3">
              {fuelings.map((fueling) => (
                <div
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                  key={fueling.id}
                >
                  <DetailList
                    items={[
                      ["Viatura", fueling.vehicleId],
                      ["Data e horário", `${formatDate(fueling.date)} ${fueling.time}`],
                      ["Responsável", fueling.responsible],
                      ["Hodômetro", `${fueling.odometer.toLocaleString("pt-BR")} km`],
                      ["Volume", `${fueling.liters.toLocaleString("pt-BR")} L`],
                      ["Valor", formatCurrency(fueling.amount)],
                      ["Saldo informado", formatCurrency(fueling.balance)],
                      [
                        "Arquivo de comprovante (não persistido)",
                        fueling.receiptName || "Não selecionado",
                      ],
                    ]}
                  />
                </div>
              ))}
            </div>
          </>
        )}
      </ReviewSection>

      <ReviewSection
        canEdit={canEdit}
        title="Alterações e providências"
        onEdit={() => onEditStep(3)}
      >
        <div className="space-y-4">
          <div>
            <h4 className="mb-2 text-sm font-semibold text-slate-700">
              Alterações
            </h4>
            {noChange ? (
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">
                O serviço transcorreu sem alterações
              </p>
            ) : (
              <ul className="space-y-2">
                {occurrences.map((occurrence) => (
                  <li
                    className="rounded-lg border border-slate-200 px-3 py-2"
                    key={occurrence.id}
                  >
                    <p className="text-xs font-semibold text-slate-600">
                      {occurrence.category}
                      {occurrence.date
                        ? ` · ${formatDate(occurrence.date)}`
                        : ""}
                      {occurrence.time ? ` · ${occurrence.time}` : ""}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">
                      {occurrence.description}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h4 className="mb-2 text-sm font-semibold text-slate-700">
              Providências por setor
            </h4>
            {allActions.length === 0 ? (
              <p className="text-sm text-slate-600">
                Nenhuma providência informada.
              </p>
            ) : (
              <DetailList
                items={allActions.map(([sector, action]) => [sector, action])}
              />
            )}
          </div>
        </div>
      </ReviewSection>

      {canEdit && !isFinalized ? (
        <>
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">
          Finalizar grava um registro completo somente no PostgreSQL local e
          bloqueia a edição comum. Não equivale a uma finalização institucional,
          assinatura ou publicação. Use apenas dados fictícios.
        </div>
        <div className="border-t border-slate-200 pt-5">
          {confirmingFinalize ? (
            <div
              aria-labelledby="confirm-local-finalization-title"
              className="rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:p-5"
              role="group"
            >
              <h3
                className="font-bold text-amber-950"
                id="confirm-local-finalization-title"
              >
                Confirmar finalização local?
              </h3>
              <p className="mt-1 text-sm leading-6 text-amber-900">
                Revise todos os dados. Esta ação grava o registro final no
                banco local e bloqueia novas edições comuns. A correção
                administrativa ainda não está disponível.
              </p>
              {!canFinalize ? (
                <p className="mt-2 text-sm font-semibold text-amber-950">
                  Salve o rascunho e aguarde a conclusão do salvamento antes de
                  finalizar.
                </p>
              ) : null}
              <div className="mt-4 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <button
                  className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b82029]"
                  onClick={() => setConfirmingFinalize(false)}
                  type="button"
                >
                  Voltar à conferência
                </button>
                <button
                  className="min-h-11 rounded-xl bg-[#b82029] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#991b23] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b82029]"
                  disabled={!completed || !canFinalize || isFinalizing}
                  onClick={onFinalize}
                  type="button"
                >
                  {isFinalizing
                    ? "Finalizando..."
                    : "Confirmar finalização local"}
                </button>
              </div>
            </div>
          ) : (
            <button
              className="min-h-11 rounded-xl bg-[#b82029] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#991b23] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b82029] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
              disabled={!completed || !canFinalize || isFinalizing}
              onClick={() => setConfirmingFinalize(true)}
              type="button"
            >
              Finalizar passagem local
            </button>
          )}
          {!completed ? (
            <p className="mt-2 text-xs text-slate-600">
              Resolva as pendências listadas acima antes de concluir a
              demonstração.
            </p>
          ) : null}
        </div>
        </>
      ) : null}
    </div>
  );
}

function participantSnapshot(
  name: string | undefined,
  id: string | null | undefined,
  rank: string | null | undefined,
  category: "officer" | "enlisted" | null | undefined,
  fullName: string | null | undefined,
  source?: "registered" | "external" | "unlinked" | null,
): string {
  if (!name?.trim()) return "Não validado";
  if (id) {
    return `${rank ?? "Graduação não informada"} · ${
      category === "officer" ? "Oficial" : "Praça"
    } · ${name} — ${fullName ?? "nome completo não informado"}`;
  }
  if (source === "external") return `${name} — Oficial externo`;
  if (source === "unlinked") return `${name} — snapshot local sem vínculo ao cadastro`;
  return `${name} — texto sem vínculo ao cadastro`;
}
