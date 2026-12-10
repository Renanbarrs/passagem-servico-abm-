import assert from "node:assert/strict";
import test from "node:test";
import { LocalStorageDutyRosterRepository } from "@/lib/duty-rosters/repository";
import type { DutyRoster } from "@/lib/duty-rosters/types";

test("mantém designações locais antigas como snapshots sem vínculo automático", async () => {
  const oldWindow = globalThis.window;
  const storage = new Map<string, string>([
    [
      "portal-abm:duty-rosters:v1",
      JSON.stringify([
        {
          date: "2025-01-15",
          officerName: "OFICIAL FICTÍCIO",
          auxiliaryName: "AUXILIAR FICTÍCIO",
          driverName: "CONDUTOR FICTÍCIO",
          notes: "",
          updatedAt: "2025-01-14T12:00:00.000Z",
        },
      ]),
    ],
  ]);
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    },
  });

  try {
    const repository = new LocalStorageDutyRosterRepository();
    const oldRoster = await repository.getByDate("2025-01-15");
    assert.equal(oldRoster?.officerName, "OFICIAL FICTÍCIO");
    assert.equal(oldRoster?.officerId, undefined);

    await repository.save({
      date: "2025-01-16",
      officerName: "OFICIAL FICTÍCIO",
      officerId: "c8b7b1ea-27b4-4a0f-917f-c189ca357255",
      officerFullName: "Nome completo fictício",
      officerRank: "Major",
      officerCategory: "officer",
      auxiliaryName: "",
      auxiliaryId: null,
      driverName: "",
      driverId: null,
      notes: "",
      updatedAt: "2025-01-15T12:00:00.000Z",
    });
    const saved = await repository.getByDate("2025-01-16");
    assert.equal(saved?.officerId, "c8b7b1ea-27b4-4a0f-917f-c189ca357255");
    assert.equal(saved?.officerRank, "Major");
  } finally {
    if (oldWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: oldWindow,
      });
    }
  }
});

test("bloqueia Auxiliar e Condutor com o mesmo UUID sem sobrescrever a escala", async () => {
  const existing: DutyRoster = {
    date: "2026-11-13",
    officerName: "",
    auxiliaryName: "FICTÍCIO HOMÔNIMO",
    auxiliaryId: "c8b7b1ea-27b4-4a0f-917f-c189ca357255",
    driverName: "FICTÍCIO HOMÔNIMO",
    driverId: "c8b7b1ea-27b4-4a0f-917f-c189ca357256",
    notes: "",
    updatedAt: "2026-11-13T12:00:00.000Z",
  };
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    },
  });
  try {
    const repository = new LocalStorageDutyRosterRepository();
    // Nomes iguais não permitem inferir identidade: com UUIDs distintos é válido.
    await repository.save(existing);
    const before = storage.get("portal-abm:duty-rosters:v1");
    await assert.rejects(
      repository.save({ ...existing, driverName: "OUTRO SNAPSHOT", driverId: existing.auxiliaryId }),
      /Auxiliar e Condutor devem ser militares diferentes/,
    );
    assert.equal(storage.get("portal-abm:duty-rosters:v1"), before);
    await assert.rejects(
      repository.save({ ...existing, date: "2026-11-14", driverId: existing.auxiliaryId }),
      /militares diferentes/,
    );
    assert.equal(await repository.getByDate("2026-11-14"), null);
    await repository.save({ ...existing, date: "2026-11-15", auxiliaryId: null, driverId: null });
    assert.equal((await repository.list()).length, 2);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
