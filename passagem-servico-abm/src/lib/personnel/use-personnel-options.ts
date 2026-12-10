"use client";

import { useEffect, useState } from "react";
import type { PersonnelSelectionOption } from "@/lib/personnel/types";
import type { PersonnelCategory } from "@/lib/personnel/ranks";

export type PersonnelOptionFilter = {
  date: string;
  category?: PersonnelCategory;
  eligibility?: "auxiliary" | "driver" | "auxiliary-or-driver";
  availableOnDate?: boolean;
};

type OptionsState = {
  key: string;
  options: PersonnelSelectionOption[];
  error: string;
};

type OptionsResult = Pick<OptionsState, "options" | "error"> & {
  loading: boolean;
};

export function usePersonnelOptions(filter: PersonnelOptionFilter): OptionsResult {
  const key = JSON.stringify([
    filter.date,
    filter.category ?? null,
    filter.eligibility ?? null,
    filter.availableOnDate ?? false,
  ]);
  const params = new URLSearchParams();
  if (filter.date) params.set("date", filter.date);
  if (filter.category) params.set("category", filter.category);
  if (filter.eligibility) params.set("eligibility", filter.eligibility);
  if (filter.availableOnDate) params.set("availableOnDate", "true");
  const requestUrl = filter.date
    ? `/api/personnel/options?${params}`
    : null;
  const [state, setState] = useState<OptionsState>({
    key: "",
    options: [],
    error: "",
  });

  useEffect(() => {
    const controller = new AbortController();
    if (!requestUrl) return () => controller.abort();

    fetch(requestUrl, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = (await response.json()) as {
          data?: PersonnelSelectionOption[];
          error?: string;
        };
        if (!response.ok) {
          throw new Error(body.error ?? "Não foi possível consultar os militares.");
        }
        if (!Array.isArray(body.data)) {
          throw new Error("A resposta do cadastro de militares está inválida.");
        }
        return body.data;
      })
      .then((options) => setState({ key, options, error: "" }))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          key,
          options: [],
          error:
            cause instanceof Error
              ? cause.message
              : "Não foi possível consultar o cadastro central de militares.",
        });
      });

    return () => controller.abort();
  }, [
    key,
    requestUrl,
  ]);

  if (!requestUrl) return { options: [], loading: false, error: "" };
  if (state.key !== key) return { options: [], loading: true, error: "" };
  return { ...state, loading: false };
}
