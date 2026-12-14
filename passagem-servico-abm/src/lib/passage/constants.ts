export const serviceVehicles = [
  { id: "APS-112", model: "Ford Ka", fuel: "Gasolina" },
  { id: "AR-99", model: "Mitsubishi L200 Triton", fuel: "Diesel S10" },
] as const;

export type ServiceVehicleId = (typeof serviceVehicles)[number]["id"];

export const serviceVehicleTankLevels = [
  "CHEIO",
  "↑ 3/4",
  "3/4",
  "↓ 3/4",
  "2/4 (meio)",
  "1/4",
] as const;

export const fuelingDecimalPlaces = {
  liters: 3,
  amount: 2,
  balance: 2,
} as const;

export const occurrenceCategories = [
  "Viaturas",
  "Patrimônio",
  "Pessoal",
  "Instalações",
  "Instruções e atividades",
  "Outros",
] as const;

export const noChangeText = "O serviço transcorreu sem alterações";
