import assert from "node:assert/strict";
import test from "node:test";
import { validateQisResponsibleName } from "@/lib/qis/rules";

test("publicação do QIS exige seleção central, mas rascunhos antigos seguem editáveis", () => {
  const missingId =
    "Selecione um militar cadastrado como responsável pelo QIS.";

  assert.equal(validateQisResponsibleName("Snapshot local", false, null), "");
  assert.equal(validateQisResponsibleName("Responsável", true, null), missingId);
  assert.equal(
    validateQisResponsibleName(
      "Responsável",
      true,
      "c8b7b1ea-27b4-4a0f-917f-c189ca357255",
    ),
    "",
  );
});
