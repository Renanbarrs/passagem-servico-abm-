"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { personnelRanks, type PersonnelCategory } from "@/lib/personnel/ranks";
import type {
  PersonnelInput,
  PersonnelRecord,
  ScaleEligibilityInput,
  UnavailabilityInput,
  UnavailabilityRecord,
} from "@/lib/personnel/types";
import { authClient } from "@/lib/auth-client";
import {
  hasPortalPermission,
  portalPermissions,
} from "@/lib/auth/permissions";

type PersonnelForm = Omit<PersonnelInput, "eligibility"> & {
  eligibility: ScaleEligibilityInput;
  category: PersonnelCategory | "";
};

const today = getTodayDate();
const emptyPersonnelForm: PersonnelForm = {
  fullName: "",
  warName: "",
  rank: "",
  category: "",
  functionalId: "",
  entryDate: today,
  active: true,
  eligibility: {
    canAuxiliary: false,
    canDriver: false,
  },
};

const emptyUnavailabilityForm: UnavailabilityInput = {
  personnelId: "",
  kind: "vacation",
  startDate: "",
  endDate: "",
  administrativeNote: "",
};

const fieldClass =
  "mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#b82029] focus:ring-4 focus:ring-[#b82029]/10";

async function requestJson<T>(
  url: string,
  init?: RequestInit,
): Promise<{ data: T }> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  const body = (await response.json()) as { data?: T; error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? "Não foi possível concluir a operação.");
  }
  return body as { data: T };
}

export default function PersonnelAdmin() {
  const { data: session } = authClient.useSession();
  const canManage = hasPortalPermission(
    session?.user.role,
    portalPermissions.personnel.manage,
  );
  const [personnel, setPersonnel] = useState<PersonnelRecord[]>([]);
  const [unavailabilities, setUnavailabilities] = useState<
    UnavailabilityRecord[]
  >([]);
  const [personForm, setPersonForm] =
    useState<PersonnelForm>(emptyPersonnelForm);
  const [unavailabilityForm, setUnavailabilityForm] =
    useState<UnavailabilityInput>(emptyUnavailabilityForm);
  const [editingPersonnelId, setEditingPersonnelId] = useState<string | null>(
    null,
  );
  const [editingUnavailabilityId, setEditingUnavailabilityId] = useState<
    string | null
  >(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingPersonnel, setSavingPersonnel] = useState(false);
  const [savingUnavailability, setSavingUnavailability] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [section, setSection] = useState<"personnel" | "unavailability">("personnel");
  const [personnelFormOpen, setPersonnelFormOpen] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      requestJson<PersonnelRecord[]>("/api/admin/personnel"),
      requestJson<UnavailabilityRecord[]>("/api/admin/unavailabilities"),
    ])
      .then(([people, absences]) => {
        if (!active) return;
        setPersonnel(people.data);
        setUnavailabilities(absences.data);
        const firstActive = people.data.find((person) => person.active);
        if (firstActive) {
          setUnavailabilityForm((current) => ({
            ...current,
            personnelId: firstActive.id,
          }));
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Não foi possível carregar os cadastros do banco local.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const visiblePersonnel = useMemo(() => {
    const query = normalize(search);
    if (!query) return personnel;
    return personnel.filter((person) =>
      normalize(`${person.fullName} ${person.warName} ${person.rank}`).includes(
        query,
      ),
    );
  }, [personnel, search]);

  function beginPersonnelEdit(person: PersonnelRecord) {
    if (!canManage) return;
    setPersonnelFormOpen(true);
    setEditingPersonnelId(person.id);
    setPersonForm({
      fullName: person.fullName,
      warName: person.warName,
      rank: person.rank,
      category: person.category,
      functionalId: person.functionalId ?? "",
      entryDate: person.entryDate,
      active: person.active,
      eligibility: {
        canAuxiliary: person.eligibility?.canAuxiliary ?? false,
        canDriver: person.eligibility?.canDriver ?? false,
      },
    });
    setFeedback("");
    setError("");
    focusForm("personnel-form");
  }

  function resetPersonnelForm() {
    setEditingPersonnelId(null);
    setPersonForm(emptyPersonnelForm);
  }

  function beginPersonnelCreate() {
    if (!canManage) return;
    resetPersonnelForm();
    setPersonnelFormOpen(true);
    setFeedback("");
    setError("");
    focusForm("personnel-form");
  }

  async function savePersonnel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage) return;
    setSavingPersonnel(true);
    setError("");
    setFeedback("");
    try {
      const result = await requestJson<PersonnelRecord>(
        editingPersonnelId
          ? `/api/admin/personnel/${editingPersonnelId}`
          : "/api/admin/personnel",
        {
          method: editingPersonnelId ? "PATCH" : "POST",
          body: JSON.stringify({
            ...personForm,
            functionalId: personForm.functionalId || null,
          }),
        },
      );
      setPersonnel((current) => {
        const remaining = current.filter((item) => item.id !== result.data.id);
        return [...remaining, result.data].sort((a, b) =>
          a.warName.localeCompare(b.warName, "pt-BR"),
        );
      });
      setFeedback(
        editingPersonnelId
          ? "Cadastro atualizado no PostgreSQL local."
          : "Militar cadastrado no PostgreSQL local.",
      );
      resetPersonnelForm();
      setPersonnelFormOpen(false);
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível salvar o militar.",
      );
    } finally {
      setSavingPersonnel(false);
    }
  }

  function beginUnavailabilityEdit(record: UnavailabilityRecord) {
    if (!canManage) return;
    setEditingUnavailabilityId(record.id);
    setUnavailabilityForm({
      personnelId: record.personnelId,
      kind: record.kind,
      startDate: record.startDate,
      endDate: record.endDate,
      administrativeNote: record.administrativeNote,
    });
    setFeedback("");
    setError("");
    focusForm("unavailability-form");
  }

  function resetUnavailabilityForm() {
    setEditingUnavailabilityId(null);
    setUnavailabilityForm(emptyUnavailabilityForm);
    const firstActive = personnel.find((person) => person.active);
    if (firstActive) {
      setUnavailabilityForm((current) => ({
        ...current,
        personnelId: firstActive.id,
      }));
    }
  }

  async function saveUnavailability(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage) return;
    setSavingUnavailability(true);
    setError("");
    setFeedback("");
    try {
      const result = await requestJson<UnavailabilityRecord>(
        editingUnavailabilityId
          ? `/api/admin/unavailabilities/${editingUnavailabilityId}`
          : "/api/admin/unavailabilities",
        {
          method: editingUnavailabilityId ? "PATCH" : "POST",
          body: JSON.stringify(unavailabilityForm),
        },
      );
      setUnavailabilities((current) => [
        result.data,
        ...current.filter((item) => item.id !== result.data.id),
      ]);
      setFeedback(
        editingUnavailabilityId
          ? "Indisponibilidade atualizada no PostgreSQL local."
          : "Férias/indisponibilidade registrada no PostgreSQL local.",
      );
      resetUnavailabilityForm();
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível salvar a indisponibilidade.",
      );
    } finally {
      setSavingUnavailability(false);
    }
  }

  async function cancelUnavailability(record: UnavailabilityRecord) {
    if (!canManage) return;
    setError("");
    setFeedback("");
    try {
      const result = await requestJson<UnavailabilityRecord>(
        `/api/admin/unavailabilities/${record.id}`,
        { method: "PATCH", body: JSON.stringify({ cancel: true }) },
      );
      setUnavailabilities((current) =>
        current.map((item) =>
          item.id === result.data.id ? result.data : item,
        ),
      );
      setFeedback("Indisponibilidade cancelada; o registro foi preservado.");
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível cancelar a indisponibilidade.",
      );
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-8 sm:py-9">
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#356cf0]">
          Administração compartilhada
        </p>
        <h1 className="mt-2 text-2xl font-extrabold text-[#17233a] sm:text-3xl">
          Cadastro de militares
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
          Consulte militares e indisponibilidades do cadastro compartilhado.
          Somente Administrador pode alterar esses registros.
        </p>
      </header>

      <div
        className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950"
        role="note"
      >
        <strong>Somente desenvolvimento local.</strong> A sessão e as
        permissões são verificadas no servidor. Usuários podem consultar; as
        alterações são restritas ao perfil Administrador. Use apenas dados
        fictícios.
      </div>

      {error ? (
        <p
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          role="alert"
        >
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
          role="status"
        >
          {feedback}
        </p>
      ) : null}
      {loading ? (
        <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
          Consultando o PostgreSQL local…
        </p>
      ) : null}

      <div aria-label="Seções do cadastro" className="flex flex-wrap gap-2 rounded-2xl border border-[#e5eaf1] bg-white p-2 shadow-sm" role="group">
        <button
          aria-pressed={section === "personnel"}
          className={`min-h-11 rounded-xl px-4 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 ${
            section === "personnel" ? "bg-[#14223c] text-white" : "text-slate-600 hover:bg-slate-100"
          }`}
          onClick={() => setSection("personnel")}
          type="button"
        >
          Militares
        </button>
        <button
          aria-pressed={section === "unavailability"}
          className={`min-h-11 rounded-xl px-4 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 ${
            section === "unavailability" ? "bg-[#14223c] text-white" : "text-slate-600 hover:bg-slate-100"
          }`}
          onClick={() => setSection("unavailability")}
          type="button"
        >
          Férias e indisponibilidades
        </button>
      </div>

      <div hidden={section !== "personnel"}>
      <div className="grid items-start gap-6">
        <section className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-[#17233a]">
                Militares cadastrados
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Consulte, cadastre ou edite os militares do Portal.
              </p>
            </div>
            {canManage ? (
              <button
                className="min-h-10 rounded-xl bg-[#14223c] px-4 py-2 text-sm font-semibold text-white hover:bg-[#21385e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                onClick={beginPersonnelCreate}
                type="button"
              >
                + Novo militar
              </button>
            ) : null}
          </div>

          <div>
            <label
              className="text-sm font-semibold text-slate-800"
              htmlFor="personnel-search"
            >
              Buscar por nome, nome de guerra ou graduação
            </label>
            <input
              className={fieldClass}
              id="personnel-search"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Digite para filtrar"
              type="search"
              value={search}
            />
          </div>

          {visiblePersonnel.length > 0 ? (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[620px] border-collapse text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-3 py-3 font-semibold">Militar</th>
                  <th className="px-3 py-3 font-semibold">Identificador</th>
                  <th className="px-3 py-3 font-semibold">Situação</th>
                  {canManage ? (
                    <th className="px-3 py-3 font-semibold">Ação</th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visiblePersonnel.map((person) => (
                  <tr key={person.id}>
                    <td className="px-3 py-3">
                      <p className="font-semibold text-slate-900">
                        {person.warName}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {person.category === "officer" ? "Oficial" : "Praça"} · {person.rank} · {person.fullName}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-slate-600">
                      {person.functionalId ?? "—"}
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                          person.active
                            ? "bg-emerald-50 text-emerald-800"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {person.active ? "Ativo" : "Inativo"}
                      </span>
                    </td>
                    {canManage ? (
                      <td className="px-3 py-3">
                        <button
                          className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                          onClick={() => beginPersonnelEdit(person)}
                          type="button"
                        >
                          Editar
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          ) : !loading && !error ? (
            <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-600">
              {personnel.length
                ? "Nenhum militar corresponde à busca."
                : "Nenhum militar cadastrado. Selecione “Novo militar” para começar."}
            </p>
          ) : null}
        </section>

        {canManage && personnelFormOpen ? <form
          className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6"
          id="personnel-form"
          onSubmit={savePersonnel}
          tabIndex={-1}
        >
          <div>
            <h2 className="text-lg font-bold text-[#17233a]">
              {editingPersonnelId ? "Editar militar" : "Novo militar"}
            </h2>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Preencha os dados do militar. O identificador interno permanece
              o mesmo após alterações.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="full-name"
              label="Nome completo"
              onChange={(fullName) =>
                setPersonForm((form) => ({ ...form, fullName }))
              }
              required
              value={personForm.fullName}
            />
            <TextField
              id="war-name"
              label="Nome de guerra"
              onChange={(warName) =>
                setPersonForm((form) => ({ ...form, warName }))
              }
              required
              value={personForm.warName}
            />
            <div>
              <label className="text-sm font-semibold text-slate-800" htmlFor="personnel-category">
                Categoria
              </label>
              <select
                className={fieldClass}
                id="personnel-category"
                onChange={(event) => {
                  const category = event.target.value as PersonnelCategory | "";
                  setPersonForm((form) => ({ ...form, category, rank: "" }));
                }}
                required
                value={personForm.category}
              >
                <option value="">Selecione</option>
                <option value="enlisted">Praça</option>
                <option value="officer">Oficial</option>
              </select>
            </div>
            <div>
              <label className="text-sm font-semibold text-slate-800" htmlFor="rank">
                Posto ou graduação
              </label>
              <select
                className={fieldClass}
                disabled={!personForm.category}
                id="rank"
                onChange={(event) => setPersonForm((form) => ({ ...form, rank: event.target.value }))}
                required
                value={personForm.rank}
              >
                <option value="">Selecione</option>
                {personForm.category
                  ? personnelRanks[personForm.category].map((rank) => (
                      <option key={rank} value={rank}>{rank}</option>
                    ))
                  : null}
              </select>
            </div>
            <TextField
              id="functional-id"
              label="Matrícula/identificador funcional (opcional)"
              onChange={(functionalId) =>
                setPersonForm((form) => ({ ...form, functionalId }))
              }
              value={personForm.functionalId ?? ""}
            />
            <TextField
              id="entry-date"
              label="Data de ingresso na unidade"
              onChange={(entryDate) =>
                setPersonForm((form) => ({ ...form, entryDate }))
              }
              required
              type="date"
              value={personForm.entryDate}
            />
          </div>

          <fieldset className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
            <legend className="px-1 text-sm font-semibold text-slate-800">
              Habilitações de Escalas
            </legend>
            <p className="text-sm text-slate-600">
              Selecione as funções para as quais o militar pode concorrer.
              Alterações passam a valer a partir do registro, respeitando a data de ingresso.
            </p>
            <CheckboxField
              checked={personForm.eligibility.canAuxiliary}
              label="Concorrer para Auxiliar"
              onChange={(canAuxiliary) =>
                setPersonForm((form) => ({
                  ...form,
                  eligibility: {
                    ...form.eligibility,
                    canAuxiliary,
                    canDriver: canAuxiliary
                      ? form.eligibility.canDriver
                      : false,
                  },
                }))
              }
            />
            <CheckboxField
              checked={personForm.eligibility.canDriver}
              label="Concorrer para Condutor (também habilita para Auxiliar)"
              onChange={(canDriver) =>
                setPersonForm((form) => ({
                  ...form,
                  eligibility: {
                    ...form.eligibility,
                    canAuxiliary: form.eligibility.canAuxiliary || canDriver,
                    canDriver,
                  },
                }))
              }
            />
          </fieldset>

          <CheckboxField
            checked={personForm.active}
            label="Militar ativo no cadastro"
            onChange={(active) => setPersonForm((form) => ({ ...form, active }))}
          />

          <div className="flex flex-wrap gap-3 border-t border-slate-200 pt-4">
            <button
              className="min-h-11 rounded-xl bg-[#b82029] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#991b22] disabled:cursor-not-allowed disabled:opacity-60"
              disabled={savingPersonnel || loading}
              type="submit"
            >
              {savingPersonnel ? "Salvando…" : "Salvar militar"}
            </button>
              <button
                className="min-h-11 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                onClick={() => {
                  resetPersonnelForm();
                  setPersonnelFormOpen(false);
                }}
                type="button"
              >
                Cancelar
              </button>
          </div>
        </form> : null}
      </div>
      </div>

      <div hidden={section !== "unavailability"}>
      {!canManage ? (
        <p className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
          Usuários podem consultar estes períodos; somente Administrador pode
          registrar, editar ou cancelar indisponibilidades.
        </p>
      ) : null}
      <section
        className={`grid items-start gap-6 ${
          canManage ? "xl:grid-cols-[minmax(320px,0.8fr)_minmax(0,1.2fr)]" : ""
        }`}
      >
        {canManage ? (
        <form
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6"
          id="unavailability-form"
          onSubmit={saveUnavailability}
          tabIndex={-1}
        >
          <div>
            <h2 className="text-lg font-bold text-[#17233a]">
              {editingUnavailabilityId
                ? "Editar indisponibilidade"
                : "Registrar férias ou indisponibilidade"}
            </h2>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Registre o período em que o militar não estará disponível.
            </p>
          </div>
          <div>
            <label
              className="text-sm font-semibold text-slate-800"
              htmlFor="absence-personnel"
            >
              Militar
            </label>
            <select
              className={fieldClass}
              id="absence-personnel"
              onChange={(event) =>
                setUnavailabilityForm((form) => ({
                  ...form,
                  personnelId: event.target.value,
                }))
              }
              required
              value={unavailabilityForm.personnelId}
            >
              <option value="">Selecione</option>
              {personnel.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.warName} — {person.rank}
                  {person.active ? "" : " (inativo)"}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              className="text-sm font-semibold text-slate-800"
              htmlFor="absence-kind"
            >
              Tipo
            </label>
            <select
              className={fieldClass}
              id="absence-kind"
              onChange={(event) =>
                setUnavailabilityForm((form) => ({
                  ...form,
                  kind: event.target.value as UnavailabilityInput["kind"],
                }))
              }
              value={unavailabilityForm.kind}
            >
              <option value="vacation">Férias</option>
              <option value="leave">Afastamento</option>
              <option value="course">Curso</option>
              <option value="other">Outra indisponibilidade</option>
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              id="absence-start"
              label="Data inicial"
              onChange={(startDate) =>
                setUnavailabilityForm((form) => ({ ...form, startDate }))
              }
              required
              type="date"
              value={unavailabilityForm.startDate}
            />
            <TextField
              id="absence-end"
              label="Data final"
              onChange={(endDate) =>
                setUnavailabilityForm((form) => ({ ...form, endDate }))
              }
              required
              type="date"
              value={unavailabilityForm.endDate}
            />
          </div>
          <div>
            <label
              className="text-sm font-semibold text-slate-800"
              htmlFor="absence-note"
            >
              Observação administrativa (opcional)
            </label>
            <textarea
              className={`${fieldClass} min-h-20 py-2`}
              id="absence-note"
              maxLength={500}
              onChange={(event) =>
                setUnavailabilityForm((form) => ({
                  ...form,
                  administrativeNote: event.target.value,
                }))
              }
              value={unavailabilityForm.administrativeNote}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              className="min-h-11 rounded-xl bg-[#14223c] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#21385e] disabled:opacity-60"
              disabled={savingUnavailability || loading}
              type="submit"
            >
              {savingUnavailability ? "Salvando…" : "Salvar período"}
            </button>
            {editingUnavailabilityId ? (
              <button
                className="min-h-11 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                onClick={resetUnavailabilityForm}
                type="button"
              >
                Cancelar edição
              </button>
            ) : null}
          </div>
        </form>
        ) : null}

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <h2 className="text-lg font-bold text-[#17233a]">
            Períodos registrados
          </h2>
          <div className="mt-4 space-y-3">
            {unavailabilities.map((record) => {
              const person = personnel.find(
                (item) => item.id === record.personnelId,
              );
              return (
                <article
                  className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 p-3"
                  key={record.id}
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      {person?.warName ?? "Militar"} · {kindLabel(record.kind)}
                    </p>
                    <p className="mt-1 text-sm text-slate-600">
                      {formatDate(record.startDate)} a {formatDate(record.endDate)}
                    </p>
                    {record.administrativeNote ? (
                      <p className="mt-1 text-xs text-slate-500">
                        {record.administrativeNote}
                      </p>
                    ) : null}
                    {record.status === "cancelled" ? (
                      <p className="mt-1 text-xs font-semibold text-slate-500">
                        Cancelada — registro preservado
                      </p>
                    ) : null}
                  </div>
                  {canManage && record.status === "active" ? (
                    <div className="flex gap-2">
                      <button
                        className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        onClick={() => beginUnavailabilityEdit(record)}
                        type="button"
                      >
                        Editar
                      </button>
                      <button
                        className="min-h-9 rounded-lg border border-red-200 px-3 text-xs font-semibold text-red-700 hover:bg-red-50"
                        onClick={() => void cancelUnavailability(record)}
                        type="button"
                      >
                        Cancelar período
                      </button>
                    </div>
                  ) : null}
                </article>
              );
            })}
            {!loading && !error && unavailabilities.length === 0 ? (
              <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
                Nenhum período registrado.
              </p>
            ) : null}
          </div>
        </section>
      </section>
      </div>
    </div>
  );
}

function focusForm(id: string) {
  requestAnimationFrame(() => {
    const form = document.getElementById(id);
    form?.focus({ preventScroll: true });
    form?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function TextField({
  id,
  label,
  value,
  onChange,
  required = false,
  type = "text",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
}) {
  return (
    <div>
      <label className="text-sm font-semibold text-slate-800" htmlFor={id}>
        {label}
      </label>
      <input
        className={fieldClass}
        id={id}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        type={type}
        value={value}
      />
    </div>
  );
}

function CheckboxField({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-7 items-start gap-3 text-sm text-slate-700">
      <input
        checked={checked}
        className="mt-0.5 size-4 rounded border-slate-300 accent-[#b82029]"
        onChange={(event) => onChange(event.target.checked)}
        type="checkbox"
      />
      <span>{label}</span>
    </label>
  );
}

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim();
}

function getTodayDate() {
  const date = new Date();
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 10);
}

function formatDate(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString("pt-BR");
}

function kindLabel(kind: UnavailabilityRecord["kind"]) {
  return {
    vacation: "Férias",
    leave: "Afastamento",
    course: "Curso",
    other: "Outra indisponibilidade",
  }[kind];
}
