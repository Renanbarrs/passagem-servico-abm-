import assert from "node:assert/strict";
import test from "node:test";
import { createInitialAlterationsData } from "@/components/alterations-data-form";
import { createInitialFuelingData } from "@/components/fueling-data-form";
import { createInitialGeneralData } from "@/components/general-data-form";
import { createInitialVehicleData } from "@/components/vehicle-data-form";
import {
  collectPassageDraftPersonnelReferences,
  parseServicePassageDraftData,
} from "@/lib/passage/draft-validation";
import {
  toServicePassageDraftRequestData,
  type ServicePassageDraftData,
} from "@/lib/passage/draft-types";
import { InputValidationError } from "@/lib/personnel/validation";

const personnelId = "c2a85d5f-bb4e-4ab8-b301-c8393a3f6848";

function makeDraftData(): ServicePassageDraftData {
  const generalData = createInitialGeneralData();
  generalData.officerName = "Oficial externo fictício";
  generalData.officerSource = "external";
  generalData.auxiliaryName = "FICTÍCIO AUXILIAR";
  generalData.auxiliaryId = personnelId;
  generalData.auxiliaryFullName = "Militar fictício auxiliar";
  generalData.auxiliaryRank = "Cabo";
  generalData.auxiliaryCategory = "enlisted";

  const fuelings = createInitialFuelingData();
  fuelings.current.responsible = "FICTÍCIO RESPONSÁVEL";
  fuelings.current.responsibleId = personnelId;
  fuelings.current.responsibleFullName = "Militar fictício responsável";
  fuelings.current.responsibleRank = "Cabo";
  fuelings.current.responsibleCategory = "enlisted";

  return {
    schemaVersion: 1,
    currentStep: 0,
    highestUnlockedStep: 0,
    generalData,
    vehicleData: createInitialVehicleData(),
    fuelings,
    alterations: createInitialAlterationsData(),
  };
}

test("preserva dados parciais e UUIDs do cadastro central", () => {
  const data = makeDraftData();

  assert.deepEqual(parseServicePassageDraftData(data), data);
  assert.deepEqual(collectPassageDraftPersonnelReferences(data), [
    {
      referenceKey: "auxiliary",
      role: "auxiliary",
      personnelId,
    },
    {
      referenceKey: "fueling-current:0",
      role: "fueling_responsible",
      personnelId,
    },
  ]);
});

test("remove snapshots do cliente para o servidor reconstruí-los pelo UUID", () => {
  const data = makeDraftData();
  const request = toServicePassageDraftRequestData(data);

  assert.equal(request.generalData.auxiliaryName, "");
  assert.equal("auxiliaryFullName" in request.generalData, false);
  assert.equal("auxiliaryRank" in request.generalData, false);
  assert.equal(request.fuelings.current.responsible, "");
  assert.equal("responsibleFullName" in request.fuelings.current, false);
  assert.equal("responsibleRank" in request.fuelings.current, false);
  assert.equal(data.generalData.auxiliaryName, "FICTÍCIO AUXILIAR");
  assert.equal(
    data.fuelings.current.responsible,
    "FICTÍCIO RESPONSÁVEL",
  );
});

test("rejeita campos desconhecidos, caminhos locais e referências inválidas", () => {
  const withUnknownField = {
    ...makeDraftData(),
    unexpected: "campo fictício",
  };
  assert.throws(
    () => parseServicePassageDraftData(withUnknownField),
    InputValidationError,
  );

  const withLocalPath = makeDraftData();
  withLocalPath.fuelings.current.receiptName =
    "C:\\Users\\Public\\comprovante.jpg";
  assert.throws(
    () => parseServicePassageDraftData(withLocalPath),
    InputValidationError,
  );

  const withInvalidPersonnelId = makeDraftData();
  withInvalidPersonnelId.generalData.auxiliaryId = "nome-não-é-identificador";
  assert.throws(
    () => parseServicePassageDraftData(withInvalidPersonnelId),
    InputValidationError,
  );
});
