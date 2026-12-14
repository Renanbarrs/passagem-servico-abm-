import type { Occurrence, OccurrenceDraft } from "@/components/alterations-data-form";
import type {
  FuelingDraft,
  ValidatedFueling,
} from "@/components/fueling-data-form";
import type { GeneralData } from "@/components/general-data-form";
import type { VehicleData, VehicleId } from "@/components/vehicle-data-form";
import {
  fuelingDecimalPlaces,
  noChangeText,
  occurrenceCategories,
  serviceVehicleTankLevels,
} from "@/lib/passage/constants";
import {
  isDateTimeWithinPeriod,
  hasAtMostDecimalPlaces,
  isValidDateInput,
  isValidTimeInput,
  parseNonNegativeSafeInteger,
} from "@/lib/passage/validation";

export type PassageFinalizationValidationInput = {
  generalData: GeneralData | null;
  vehicleData: Record<VehicleId, VehicleData>;
  fuelings: ValidatedFueling[];
  currentFueling: FuelingDraft;
  occurrences: Occurrence[];
  currentOccurrence: OccurrenceDraft;
};

export function getPassageFinalizationWarnings(
  input: PassageFinalizationValidationInput,
): string[] {
  const {
    generalData,
    vehicleData,
    fuelings,
    currentFueling,
    occurrences,
    currentOccurrence,
  } = input;
  const warnings: string[] = [];

  if (!generalData) {
    warnings.push("Os dados gerais ainda não foram validados.");
  } else {
    const validServicePeriod =
      isValidDateInput(generalData.startDate) &&
      isValidTimeInput(generalData.startTime) &&
      isValidDateInput(generalData.endDate) &&
      isValidTimeInput(generalData.endTime);
    if (!validServicePeriod) {
      warnings.push("Confira as datas e os horários do serviço.");
    } else if (
      generalData.endDate < generalData.startDate ||
      (generalData.endDate === generalData.startDate &&
        generalData.endTime < generalData.startTime)
    ) {
      warnings.push("A data ou horário final não pode anteceder o início.");
    }

    if (!generalData.officerName.trim()) {
      warnings.push("Informe o Oficial de Dia.");
    } else if (
      !generalData.officerId &&
      generalData.officerSource !== "external"
    ) {
      warnings.push(
        "Selecione um Oficial cadastrado ou informe explicitamente um Oficial externo.",
      );
    }
    if (!generalData.auxiliaryId || !generalData.driverId) {
      warnings.push("Selecione Auxiliar e Condutor cadastrados.");
    }
    if (!generalData.auxiliaryName.trim() || !generalData.driverName.trim()) {
      warnings.push("Informe os nomes do Auxiliar e do Condutor.");
    }
  }

  for (const id of ["APS-112", "AR-99"] as const) {
    const vehicle = vehicleData[id];
    if (vehicle.status === "Baixada") {
      if (!vehicle.notes.trim()) {
        warnings.push(`Informe a justificativa da baixa da viatura ${id}.`);
      }
      const initial = vehicle.initialOdometer.trim()
        ? parseNonNegativeSafeInteger(vehicle.initialOdometer)
        : null;
      const final = vehicle.finalOdometer.trim()
        ? parseNonNegativeSafeInteger(vehicle.finalOdometer)
        : null;
      if (vehicle.initialOdometer.trim() && initial === null) {
        warnings.push(`Confira o hodômetro inicial da viatura ${id}.`);
      }
      if (vehicle.finalOdometer.trim() && final === null) {
        warnings.push(`Confira o hodômetro final da viatura ${id}.`);
      }
      if (initial !== null && final !== null && final < initial) {
        warnings.push(`Confira o hodômetro final da viatura ${id}.`);
      }
      if (
        vehicle.tankLevel &&
        !serviceVehicleTankLevels.some((level) => level === vehicle.tankLevel)
      ) {
        warnings.push(`Informe um nível válido do tanque da viatura ${id}.`);
      }
      continue;
    }

    const initial = parseNonNegativeSafeInteger(vehicle.initialOdometer);
    const final = parseNonNegativeSafeInteger(vehicle.finalOdometer);
    if (initial === null) {
      warnings.push(`Confira o hodômetro inicial da viatura ${id}.`);
    }
    if (final === null || (initial !== null && final < initial)) {
      warnings.push(`Confira o hodômetro final da viatura ${id}.`);
    }
    if (
      !serviceVehicleTankLevels.some((level) => level === vehicle.tankLevel)
    ) {
      warnings.push(`Informe um nível válido do tanque da viatura ${id}.`);
    }
  }

  if (occurrences.length === 0) {
    warnings.push("Registre uma ocorrência ou confirme “Sem alteração”.");
  }
  const noChangeOccurrences = occurrences.filter(
    (occurrence) => occurrence.isNoChange,
  );
  const realOccurrences = occurrences.filter(
    (occurrence) => !occurrence.isNoChange,
  );
  if (noChangeOccurrences.length > 0) {
    if (
      noChangeOccurrences.length !== 1 ||
      realOccurrences.length > 0 ||
      noChangeOccurrences[0].category !== "Sem alteração" ||
      noChangeOccurrences[0].description !== noChangeText ||
      Boolean(noChangeOccurrences[0].date) ||
      Boolean(noChangeOccurrences[0].time)
    ) {
      warnings.push("Revise a confirmação exclusiva de “Sem alteração”.");
    }
  } else {
    for (const occurrence of realOccurrences) {
      if (
        !occurrenceCategories.some(
          (category) => category === occurrence.category,
        ) ||
        !occurrence.description.trim()
      ) {
        warnings.push("Revise a categoria e a descrição das ocorrências.");
        break;
      }
      if (occurrence.date && !isValidDateInput(occurrence.date)) {
        warnings.push("Informe datas válidas nas ocorrências.");
        break;
      }
      if (occurrence.time && !isValidTimeInput(occurrence.time)) {
        warnings.push("Informe horários válidos nas ocorrências.");
        break;
      }
    }
  }

  if (
    currentOccurrence.category ||
    currentOccurrence.date ||
    currentOccurrence.time ||
    currentOccurrence.description.trim()
  ) {
    warnings.push(
      "Conclua e adicione ou limpe a ocorrência que ainda está em preenchimento.",
    );
  }

  if (hasPendingFueling(currentFueling)) {
    warnings.push(
      "Conclua e adicione ou limpe o abastecimento que ainda está em preenchimento.",
    );
  }

  if (fuelings.length > 0 && generalData) {
    for (const fueling of fuelings) {
      validateFueling(fueling, vehicleData, generalData, warnings);
    }
  }

  return warnings;
}

function hasPendingFueling(current: FuelingDraft) {
  return Boolean(
    current.vehicleId ||
      current.time ||
      current.responsible.trim() ||
      current.responsibleId ||
      current.odometer.trim() ||
      current.liters.trim() ||
      current.amount.trim() ||
      current.balance.trim(),
  );
}

function validateFueling(
  fueling: ValidatedFueling,
  vehicleData: Record<VehicleId, VehicleData>,
  generalData: GeneralData,
  warnings: string[],
) {
  const vehicle = vehicleData[fueling.vehicleId];
  const initial = parseNonNegativeSafeInteger(vehicle.initialOdometer);
  const final = parseNonNegativeSafeInteger(vehicle.finalOdometer);
  if (
    !Number.isSafeInteger(fueling.odometer) ||
    fueling.odometer < 0 ||
    !Number.isFinite(fueling.liters) ||
    fueling.liters < 0 ||
    !Number.isFinite(fueling.amount) ||
    fueling.amount < 0 ||
    !Number.isFinite(fueling.balance) ||
    fueling.balance < 0 ||
    fueling.liters >= 1_000_000_000 ||
    fueling.amount >= 10_000_000_000 ||
    fueling.balance >= 10_000_000_000 ||
    !fueling.responsible.trim() ||
    !fueling.responsibleId
  ) {
    warnings.push(`Revise os valores do abastecimento ${fueling.id}.`);
    return;
  }
  let hasInvalidDecimalPrecision = false;
  if (!hasAtMostDecimalPlaces(fueling.liters, fuelingDecimalPlaces.liters)) {
    warnings.push(
      `O volume do abastecimento ${fueling.id} deve ter no máximo ${fuelingDecimalPlaces.liters} casas decimais.`,
    );
    hasInvalidDecimalPrecision = true;
  }
  if (!hasAtMostDecimalPlaces(fueling.amount, fuelingDecimalPlaces.amount)) {
    warnings.push(
      `O valor do abastecimento ${fueling.id} deve ter no máximo ${fuelingDecimalPlaces.amount} casas decimais.`,
    );
    hasInvalidDecimalPrecision = true;
  }
  if (!hasAtMostDecimalPlaces(fueling.balance, fuelingDecimalPlaces.balance)) {
    warnings.push(
      `O saldo do abastecimento ${fueling.id} deve ter no máximo ${fuelingDecimalPlaces.balance} casas decimais.`,
    );
    hasInvalidDecimalPrecision = true;
  }
  if (hasInvalidDecimalPrecision) return;

  if (!isValidDateInput(fueling.date) || !isValidTimeInput(fueling.time)) {
    warnings.push(
      `Revise a data e o horário do abastecimento ${fueling.id}.`,
    );
    return;
  }
  if (!isDateTimeWithinPeriod(fueling.date, fueling.time, generalData)) {
    warnings.push(
      `O abastecimento ${fueling.id} está fora do período do serviço.`,
    );
  }
  if (
    initial !== null &&
    final !== null &&
    final >= initial &&
    (fueling.odometer < initial || fueling.odometer > final)
  ) {
    warnings.push(
      `O hodômetro do abastecimento ${fueling.id} está fora do intervalo atual da viatura ${fueling.vehicleId}.`,
    );
  }
}
