import "server-only";

import type { PoolClient, QueryResultRow } from "pg";
import type {
  PassageDraftPersonnelReference,
} from "@/lib/passage/draft-validation";
import { collectPassageDraftPersonnelReferences } from "@/lib/passage/draft-validation";
import type { ServicePassageDraftData } from "@/lib/passage/draft-types";
import { InputValidationError } from "@/lib/personnel/validation";
import { isValidDateInput } from "@/lib/passage/validation";
import type { PersonnelCategory } from "@/lib/personnel/ranks";

type EligibilitySnapshot = {
  canAuxiliary: boolean;
  canDriver: boolean;
  validFrom: string;
  validUntil: string | null;
};

type PersonnelSnapshot = {
  id: string;
  fullName: string;
  name: string;
  rank: string;
  category: PersonnelCategory;
  active: boolean;
  entryDate: string;
  eligibility: EligibilitySnapshot[];
};

type PersonnelRow = QueryResultRow & Omit<PersonnelSnapshot, "eligibility">;
type EligibilityRow = QueryResultRow & {
  personnelId: string;
  canAuxiliary: boolean;
  canDriver: boolean;
  validFrom: string;
  validUntil: string | null;
};

export async function resolvePassageDraftPersonnelSnapshots(
  client: PoolClient,
  data: ServicePassageDraftData,
): Promise<ServicePassageDraftData> {
  const references = collectPassageDraftPersonnelReferences(data);
  const personnelIds = [...new Set(references.map(({ personnelId }) => personnelId))];
  const people = new Map<string, PersonnelSnapshot>();

  if (personnelIds.length > 0) {
    const personnel = await client.query<PersonnelRow>(
      `SELECT
         p.id::text AS id,
         p.full_name AS "fullName",
         p.war_name AS name,
         p.rank,
         r.category,
         p.active,
         p.entry_date::text AS "entryDate"
       FROM personnel p
       JOIN personnel_ranks r ON r.name = p.rank
       WHERE p.id = ANY($1::uuid[])
       FOR SHARE OF p`,
      [personnelIds],
    );
    if (personnel.rowCount !== personnelIds.length) {
      throw new InputValidationError(
        "Um militar selecionado não está mais disponível no cadastro central.",
      );
    }

    const eligibility = await client.query<EligibilityRow>(
      `SELECT
         personnel_id::text AS "personnelId",
         can_auxiliary AS "canAuxiliary",
         can_driver AS "canDriver",
         valid_from::text AS "validFrom",
         valid_until::text AS "validUntil"
       FROM personnel_eligibility_history
       WHERE personnel_id = ANY($1::uuid[])
         AND status = 'active'
       ORDER BY personnel_id, valid_from
       FOR SHARE`,
      [personnelIds],
    );
    const eligibilityById = new Map<string, EligibilitySnapshot[]>();
    for (const row of eligibility.rows) {
      const entries = eligibilityById.get(row.personnelId) ?? [];
      entries.push({
        canAuxiliary: row.canAuxiliary,
        canDriver: row.canDriver,
        validFrom: row.validFrom,
        validUntil: row.validUntil,
      });
      eligibilityById.set(row.personnelId, entries);
    }

    for (const person of personnel.rows) {
      people.set(person.id, {
        ...person,
        eligibility: eligibilityById.get(person.id) ?? [],
      });
    }
  }

  for (const reference of references) {
    const person = people.get(reference.personnelId);
    if (!person) {
      throw new InputValidationError(
        "Um militar selecionado não está mais disponível no cadastro central.",
      );
    }
    validatePersonnelReference(reference, person, getReferenceDate(data, reference));
    validateSubmittedSnapshot(data, reference, person);
  }

  const generalData = { ...data.generalData };
  if (generalData.officerId) {
    applySnapshot(generalData, "officer", people.get(generalData.officerId));
  } else {
    rejectUnlinkedOfficerSnapshot(generalData);
    generalData.officerFullName = null;
    generalData.officerRank = null;
    generalData.officerCategory = null;
  }
  if (generalData.auxiliaryId) {
    applySnapshot(
      generalData,
      "auxiliary",
      people.get(generalData.auxiliaryId),
    );
  } else {
    generalData.auxiliaryFullName = null;
    generalData.auxiliaryRank = null;
    generalData.auxiliaryCategory = null;
  }
  if (generalData.driverId) {
    applySnapshot(generalData, "driver", people.get(generalData.driverId));
  } else {
    generalData.driverFullName = null;
    generalData.driverRank = null;
    generalData.driverCategory = null;
  }

  const entries = data.fuelings.entries.map((fueling) => {
    const person = fueling.responsibleId
      ? people.get(fueling.responsibleId)
      : undefined;
    return {
      ...fueling,
      responsible: person?.name ?? fueling.responsible,
      responsibleFullName: person?.fullName ?? null,
      responsibleRank: person?.rank ?? null,
      responsibleCategory: person?.category ?? null,
    };
  });
  const currentPerson = data.fuelings.current.responsibleId
    ? people.get(data.fuelings.current.responsibleId)
    : undefined;

  return {
    ...data,
    generalData,
    fuelings: {
      ...data.fuelings,
      entries,
      current: {
        ...data.fuelings.current,
        responsible: currentPerson?.name ?? data.fuelings.current.responsible,
        responsibleFullName: currentPerson?.fullName ?? null,
        responsibleRank: currentPerson?.rank ?? null,
        responsibleCategory: currentPerson?.category ?? null,
      },
    },
  };
}

function validatePersonnelReference(
  reference: PassageDraftPersonnelReference,
  person: PersonnelSnapshot,
  serviceDate: string | null,
) {
  if (!person.active) {
    throw new InputValidationError(
      "Um militar selecionado está inativo no cadastro central.",
    );
  }
  if (serviceDate && person.entryDate > serviceDate) {
    throw new InputValidationError(
      "Um militar selecionado ainda não havia ingressado na data do serviço.",
    );
  }
  if (reference.role === "officer") {
    if (person.category !== "officer") {
      throw new InputValidationError(
        "O Oficial de Dia selecionado não corresponde à função do campo.",
      );
    }
    return;
  }
  if (person.category !== "enlisted") {
    throw new InputValidationError(
      "O militar selecionado não corresponde à função do campo.",
    );
  }
  if (!serviceDate) return;

  const eligible = person.eligibility.some(
    (item) =>
      item.validFrom <= serviceDate &&
      (item.validUntil === null || item.validUntil >= serviceDate) &&
      (reference.role === "auxiliary"
        ? item.canAuxiliary
        : reference.role === "driver"
          ? item.canDriver
          : item.canAuxiliary || item.canDriver),
  );
  if (!eligible) {
    throw new InputValidationError(
      "Um militar selecionado não está habilitado para a função na data informada.",
    );
  }
}

function getReferenceDate(
  data: ServicePassageDraftData,
  reference: PassageDraftPersonnelReference,
) {
  if (reference.role !== "fueling_responsible") {
    return isValidDateInput(data.generalData.startDate)
      ? data.generalData.startDate
      : null;
  }
  if (reference.referenceKey === `fueling-current:${data.fuelings.current.id}`) {
    const date = data.fuelings.current.date;
    return isValidDateInput(date) ? date : null;
  }
  const fuelingId = Number(reference.referenceKey.slice("fueling:".length));
  const fueling = data.fuelings.entries.find(({ id }) => id === fuelingId);
  return fueling && isValidDateInput(fueling.date) ? fueling.date : null;
}

function validateSubmittedSnapshot(
  data: ServicePassageDraftData,
  reference: PassageDraftPersonnelReference,
  person: PersonnelSnapshot,
) {
  const submitted = getSubmittedSnapshot(data, reference.referenceKey);
  if (
    submitted &&
    ((submitted.name !== null &&
      submitted.name.trim() !== "" &&
      submitted.name !== person.name) ||
      (submitted.fullName !== null &&
        submitted.fullName !== person.fullName) ||
      (submitted.rank !== null && submitted.rank !== person.rank) ||
      (submitted.category !== null &&
        submitted.category !== person.category))
  ) {
    throw new InputValidationError(
      "Os dados de snapshot enviados não correspondem ao cadastro central.",
    );
  }
}

function getSubmittedSnapshot(
  data: ServicePassageDraftData,
  referenceKey: string,
) {
  const generalData = data.generalData;
  if (referenceKey === "officer") {
    return {
      name: generalData.officerName,
      fullName: generalData.officerFullName,
      rank: generalData.officerRank,
      category: generalData.officerCategory,
    };
  }
  if (referenceKey === "auxiliary") {
    return {
      name: generalData.auxiliaryName,
      fullName: generalData.auxiliaryFullName,
      rank: generalData.auxiliaryRank,
      category: generalData.auxiliaryCategory,
    };
  }
  if (referenceKey === "driver") {
    return {
      name: generalData.driverName,
      fullName: generalData.driverFullName,
      rank: generalData.driverRank,
      category: generalData.driverCategory,
    };
  }
  if (referenceKey.startsWith("fueling-current:")) {
    const fueling = data.fuelings.current;
    return {
      name: fueling.responsible,
      fullName: fueling.responsibleFullName,
      rank: fueling.responsibleRank,
      category: fueling.responsibleCategory,
    };
  }
  if (referenceKey.startsWith("fueling:")) {
    const fuelingId = Number(referenceKey.slice("fueling:".length));
    const fueling = data.fuelings.entries.find(({ id }) => id === fuelingId);
    if (!fueling) return null;
    return {
      name: fueling.responsible,
      fullName: fueling.responsibleFullName,
      rank: fueling.responsibleRank,
      category: fueling.responsibleCategory,
    };
  }
  return null;
}

function applySnapshot(
  generalData: ServicePassageDraftData["generalData"],
  role: "officer" | "auxiliary" | "driver",
  person: PersonnelSnapshot | undefined,
) {
  if (!person) {
    throw new InputValidationError(
      "Um militar selecionado não está mais disponível no cadastro central.",
    );
  }
  if (role === "officer") {
    generalData.officerName = person.name;
    generalData.officerFullName = person.fullName;
    generalData.officerRank = person.rank;
    generalData.officerCategory = person.category;
  } else if (role === "auxiliary") {
    generalData.auxiliaryName = person.name;
    generalData.auxiliaryFullName = person.fullName;
    generalData.auxiliaryRank = person.rank;
    generalData.auxiliaryCategory = person.category;
  } else {
    generalData.driverName = person.name;
    generalData.driverFullName = person.fullName;
    generalData.driverRank = person.rank;
    generalData.driverCategory = person.category;
  }
}

function rejectUnlinkedOfficerSnapshot(
  generalData: ServicePassageDraftData["generalData"],
) {
  if (
    generalData.officerFullName !== null ||
    generalData.officerRank !== null ||
    generalData.officerCategory !== null
  ) {
    throw new InputValidationError(
      "Oficial sem UUID não pode enviar snapshot de militar cadastrado.",
    );
  }
}
