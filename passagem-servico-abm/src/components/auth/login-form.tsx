"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";

export default function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");

    try {
      const result = await authClient.signIn.email({
        email: email.trim().toLowerCase(),
        password,
        rememberMe: true,
      });
      if (result.error) {
        setError(
          result.error.status === 429
            ? "Muitas tentativas. Aguarde antes de tentar novamente."
            : "Não foi possível entrar. Verifique as credenciais ou a situação da conta.",
        );
        return;
      }
      setPassword("");
      router.replace("/");
      router.refresh();
    } catch {
      setError("Não foi possível conectar à autenticação local.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f3f6fa] px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center gap-3">
          <Image
            alt=""
            className="size-12 rounded-xl bg-white object-contain p-0.5"
            height={910}
            priority
            src="/abm-logo.png"
            width={768}
          />
          <div>
            <p className="text-xs font-extrabold tracking-[0.12em] text-[#17233a]">
              PORTAL ABM
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Autenticação local de desenvolvimento
            </p>
          </div>
        </div>

        <h1 className="mt-8 text-2xl font-bold tracking-tight text-[#17233a]">
          Entrar no Portal
        </h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Use a conta criada pelo administrador local. Não há cadastro público
          nem envio de e-mail nesta etapa.
        </p>

        <form className="mt-6 space-y-4" onSubmit={submit}>
          <label className="block text-sm font-semibold text-slate-800">
            E-mail de acesso
            <input
              autoComplete="username"
              className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
          </label>
          <label className="block text-sm font-semibold text-slate-800">
            Senha
            <input
              autoComplete="current-password"
              className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </label>

          {error ? (
            <p className="text-sm text-red-700" role="alert">
              {error}
            </p>
          ) : null}

          <button
            className="min-h-12 w-full rounded-xl bg-[#172f58] px-4 text-sm font-bold text-white transition hover:bg-[#244574] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-wait disabled:opacity-60"
            disabled={pending}
            type="submit"
          >
            {pending ? "Validando..." : "Entrar"}
          </button>
        </form>

        <p className="mt-5 text-xs leading-5 text-slate-500">
          A sessão é armazenada no PostgreSQL local e expira após oito horas.
          Use somente contas e dados fictícios.
        </p>
      </section>
    </main>
  );
}
