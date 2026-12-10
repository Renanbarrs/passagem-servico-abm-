"use client";

import { useState } from "react";

const buttonClass =
  "min-h-10 rounded-lg border border-[#172f58] px-4 text-xs font-bold text-[#172f58] hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50";

export default function SaveGenerationButton({
  generationJobId,
  label,
  onSaved,
}: {
  generationJobId: string;
  label: "Salvar rascunho" | "Salvar simulação";
  onSaved: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function save() {
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/scale-generation/saved", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ generationJobId }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(readError(payload));
      }
      if (
        !isRecord(payload) ||
        !isRecord(payload.data) ||
        typeof payload.data.id !== "string" ||
        payload.data.administrativeStatus !== "draft" ||
        typeof payload.created !== "boolean"
      ) {
        throw new Error("A API não confirmou o rascunho salvo.");
      }
      setMessage(
        payload.created
          ? "Resultado salvo como rascunho fictício; não foi publicado."
          : "Este resultado já estava salvo como rascunho.",
      );
      onSaved();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível salvar o resultado.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4">
      <button
        className={buttonClass}
        disabled={saving || !generationJobId}
        onClick={() => void save()}
        type="button"
      >
        {saving ? "Salvando..." : label}
      </button>
      {message ? (
        <p className="mt-2 text-xs text-emerald-800" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="mt-2 text-xs text-red-700" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readError(value: unknown) {
  return isRecord(value) && typeof value.error === "string"
    ? value.error
    : "A solicitação de salvamento falhou.";
}
