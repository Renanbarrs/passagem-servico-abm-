import Link from "next/link";
import PortalShell from "@/components/portal/portal-shell";

export default function AccessDeniedPage() {
  return (
    <PortalShell>
      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-8">
        <section className="rounded-2xl border border-amber-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-amber-800">
            Acesso restrito
          </p>
          <h1 className="mt-2 text-2xl font-bold text-[#17233a]">
            Sua conta não tem essa permissão
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            As permissões são verificadas no servidor. Se precisar acessar
            esta área, solicite ao administrador local que revise seu perfil.
          </p>
          <Link
            className="mt-5 inline-flex min-h-10 items-center rounded-lg bg-[#172f58] px-4 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
            href="/"
          >
            Voltar ao início
          </Link>
        </section>
      </main>
    </PortalShell>
  );
}
