"use client";

import { useEffect, useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import type {
  AccountPersonnelOption,
  PortalAccount,
} from "@/lib/auth/accounts";
import {
  hasPortalPermission,
  isPortalRole,
  portalPermissions,
  portalRoleLabel,
  type PortalRole,
} from "@/lib/auth/permissions";

type AccountDraft = Pick<PortalAccount, "active" | "personnelId" | "role">;

const roleOptions: PortalRole[] = [
  "administrator",
  "user",
];

export default function AccountManagement() {
  const { data: session } = authClient.useSession();
  const canManage = hasPortalPermission(
    session?.user.role,
    portalPermissions.accounts.manage,
  );
  const [accounts, setAccounts] = useState<PortalAccount[]>([]);
  const [personnel, setPersonnel] = useState<AccountPersonnelOption[]>([]);
  const [drafts, setDrafts] = useState<Record<string, AccountDraft>>({});
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [role, setRole] = useState<PortalRole>("user");
  const [personnelId, setPersonnelId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchData("/api/admin/accounts"),
      canManage
        ? fetchData("/api/admin/accounts/personnel-options")
        : Promise.resolve([]),
    ])
      .then(([accountData, personnelData]) => {
        if (!active) return;
        if (
          !Array.isArray(accountData) ||
          !accountData.every(isPortalAccount) ||
          !Array.isArray(personnelData) ||
          !personnelData.every(isAccountPersonnelOption)
        ) {
          throw new Error("A API retornou dados de conta ou militar inválidos.");
        }
        const accountResult = accountData;
        const personnelResult = personnelData;
        setAccounts(accountResult);
        setPersonnel(personnelResult);
        setDrafts(
          Object.fromEntries(
            accountResult.map((account) => [
              account.id,
              {
                active: account.active,
                personnelId: account.personnelId,
                role: account.role,
              },
            ]),
          ),
        );
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Não foi possível carregar as contas locais.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canManage]);

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage) return;
    setError("");
    setMessage("");
    if (password !== passwordConfirmation) {
      setError("As senhas informadas não coincidem.");
      return;
    }
    if (password.length < 12) {
      setError("A senha deve conter pelo menos 12 caracteres.");
      return;
    }

    setSaving(true);
    try {
      const createdData = await fetchData("/api/admin/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          password,
          role,
          personnelId: personnelId || null,
        }),
      });
      if (!isPortalAccount(createdData)) {
        throw new Error("A API não confirmou os dados da conta criada.");
      }
      const created = createdData;
      setAccounts((current) => [created, ...current]);
      setDrafts((current) => ({
        ...current,
        [created.id]: {
          active: created.active,
          personnelId: created.personnelId,
          role: created.role,
        },
      }));
      setName("");
      setEmail("");
      setPassword("");
      setPasswordConfirmation("");
      setRole("user");
      setPersonnelId("");
      setMessage("Conta criada no PostgreSQL local.");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível criar a conta.",
      );
    } finally {
      setSaving(false);
    }
  }

  function updateDraft(
    id: string,
    field: keyof AccountDraft,
    value: AccountDraft[keyof AccountDraft],
  ) {
    setDrafts((current) => ({
      ...current,
      [id]: { ...current[id], [field]: value },
    }));
  }

  async function saveAccount(id: string) {
    if (!canManage) return;
    const draft = drafts[id];
    if (!draft) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const updatedData = await fetchData(
        `/api/admin/accounts/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(draft),
        },
      );
      if (!isPortalAccount(updatedData)) {
        throw new Error("A API não confirmou os dados da conta atualizada.");
      }
      const updated = updatedData;
      setAccounts((current) =>
        current.map((account) => (account.id === id ? updated : account)),
      );
      setDrafts((current) => ({
        ...current,
        [id]: {
          active: updated.active,
          personnelId: updated.personnelId,
          role: updated.role,
        },
      }));
      setMessage("Alterações da conta salvas.");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível atualizar a conta.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-8 sm:py-9">
      <header>
        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#356cf0]">
          Administração · desenvolvimento local
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#17233a] sm:text-3xl">
          Contas de acesso
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
          Contas são independentes do cadastro de militares. Todos podem
          consultar contas e vínculos; somente Administrador pode criar ou
          alterar perfis, vínculos e estado ativo.
        </p>
      </header>

      {canManage ? (
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h2 className="text-lg font-bold text-[#17233a]">Criar conta local</h2>
        <p className="mt-1 text-xs leading-5 text-slate-600">
          Defina uma senha de pelo menos 12 caracteres e entregue-a ao usuário
          por um canal local apropriado. Nenhum e-mail é enviado.
        </p>
        <form
          className="mt-4 grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => void createAccount(event)}
        >
          <label className="text-xs font-semibold text-slate-700">
            Nome de exibição
            <input
              autoComplete="name"
              className={fieldClass}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
              required
              value={name}
            />
          </label>
          <label className="text-xs font-semibold text-slate-700">
            E-mail de acesso
            <input
              autoComplete="off"
              className={fieldClass}
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
          </label>
          <label className="text-xs font-semibold text-slate-700">
            Senha inicial
            <input
              autoComplete="new-password"
              className={fieldClass}
              maxLength={128}
              minLength={12}
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </label>
          <label className="text-xs font-semibold text-slate-700">
            Confirmar senha
            <input
              autoComplete="new-password"
              className={fieldClass}
              maxLength={128}
              minLength={12}
              onChange={(event) => setPasswordConfirmation(event.target.value)}
              required
              type="password"
              value={passwordConfirmation}
            />
          </label>
          <label className="text-xs font-semibold text-slate-700">
            Perfil de desenvolvimento
            <select
              className={fieldClass}
              onChange={(event) => {
                if (isPortalRole(event.target.value)) setRole(event.target.value);
              }}
              value={role}
            >
              {roleOptions.map((option) => (
                <option key={option} value={option}>
                  {portalRoleLabel(option)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-700">
            Militar associado (opcional)
            <select
              className={fieldClass}
              onChange={(event) => setPersonnelId(event.target.value)}
              value={personnelId}
            >
              <option value="">Sem associação</option>
              {personnel.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name} · {person.rank} · {person.id}
                </option>
              ))}
            </select>
          </label>
          <div className="sm:col-span-2">
            <button
              className="min-h-11 rounded-xl bg-[#172f58] px-4 text-sm font-bold text-white disabled:opacity-50"
              disabled={saving}
              type="submit"
            >
              {saving ? "Salvando..." : "Criar conta"}
            </button>
          </div>
        </form>
      </section>
      ) : (
        <p className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
          Modo de consulta. O perfil Usuário pode visualizar as contas e os
          vínculos, mas não pode alterá-los.
        </p>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#17233a]">
              Contas cadastradas
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Perfis provisórios de desenvolvimento; não representam
              delegações institucionais.
            </p>
          </div>
          <span className="rounded-full bg-blue-50 px-3 py-1 text-[10px] font-semibold text-blue-800">
            Conectado: {session?.user.email ?? "sessão validada"}
          </span>
        </div>

        {error ? (
          <p className="mt-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}
        {message ? (
          <p className="mt-3 text-sm text-emerald-800" role="status">
            {message}
          </p>
        ) : null}
        {loading ? (
          <p className="mt-4 text-sm text-slate-600" role="status">
            Consultando contas locais...
          </p>
        ) : accounts.length === 0 ? (
          <p className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-600">
            Nenhuma conta adicional cadastrada.
          </p>
        ) : (
          <ul className="mt-4 space-y-3">
            {accounts.map((account) => {
              const draft = drafts[account.id];
              const isCurrentAccount = account.id === session?.user.id;
              return (
                <li
                  className="rounded-xl border border-slate-200 p-3 sm:p-4"
                  key={account.id}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900">
                        {account.name}
                        {isCurrentAccount ? " · sua conta" : ""}
                      </p>
                      <p className="truncate text-xs text-slate-600">
                        {account.email}
                      </p>
                      <p className="mt-1 text-[10px] text-slate-500">
                        Criada em {formatTimestamp(account.createdAt)}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                        account.active
                          ? "bg-emerald-50 text-emerald-800"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {account.active ? "Ativa" : "Inativa"}
                    </span>
                  </div>

                  {canManage && draft ? (
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      <label className="text-xs font-semibold text-slate-700">
                        Perfil
                        <select
                          className={fieldClass}
                          disabled={saving || (isCurrentAccount && account.role === "administrator")}
                          onChange={(event) => {
                            if (isPortalRole(event.target.value)) {
                              updateDraft(account.id, "role", event.target.value);
                            }
                          }}
                          value={draft.role}
                        >
                          {roleOptions.map((option) => (
                            <option key={option} value={option}>
                              {portalRoleLabel(option)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-xs font-semibold text-slate-700">
                        Militar associado
                        <select
                          className={fieldClass}
                          disabled={saving}
                          onChange={(event) =>
                            updateDraft(
                              account.id,
                              "personnelId",
                              event.target.value || null,
                            )
                          }
                          value={draft.personnelId ?? ""}
                        >
                          <option value="">Sem associação</option>
                          {personnel.map((person) => (
                            <option key={person.id} value={person.id}>
                              {person.name} · {person.rank} · {person.id}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="flex min-h-11 items-center gap-2 self-end rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-700">
                        <input
                          checked={draft.active}
                          disabled={saving || isCurrentAccount}
                          onChange={(event) =>
                            updateDraft(account.id, "active", event.target.checked)
                          }
                          type="checkbox"
                        />
                        Conta ativa
                      </label>
                      <div className="sm:col-span-3">
                        <button
                          className="min-h-10 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                          disabled={saving}
                          onClick={() => void saveAccount(account.id)}
                          type="button"
                        >
                          Salvar alterações
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-slate-600">
                      Perfil: {portalRoleLabel(account.role)}
                    </p>
                  )}

                  <p className="mt-2 text-[10px] text-slate-500">
                    Militar vinculado:{" "}
                    {account.personnelName
                      ? `${account.personnelName} · ${account.personnelRank ?? "posto não informado"}`
                      : account.personnelId ?? "nenhum"}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

const fieldClass =
  "mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500";

async function fetchData(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      ...(init?.headers ?? {}),
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  const payload: unknown = await response.json();
  if (!response.ok) {
    throw new Error(readError(payload));
  }
  if (!isRecord(payload) || !("data" in payload)) {
    throw new Error("A API retornou uma resposta de conta inválida.");
  }
  return payload.data;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPortalAccount(value: unknown): value is PortalAccount {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.email === "string" &&
    isPortalRole(value.role) &&
    typeof value.active === "boolean" &&
    (value.personnelId === null || typeof value.personnelId === "string") &&
    (value.personnelName === null || typeof value.personnelName === "string") &&
    (value.personnelRank === null || typeof value.personnelRank === "string") &&
    typeof value.createdAt === "string"
  );
}

function isAccountPersonnelOption(
  value: unknown,
): value is AccountPersonnelOption {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.rank === "string"
  );
}

function readError(payload: unknown) {
  return isRecord(payload) && typeof payload.error === "string"
    ? payload.error
    : "Não foi possível concluir a operação de conta.";
}

function formatTimestamp(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "data inválida"
    : new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(date);
}
