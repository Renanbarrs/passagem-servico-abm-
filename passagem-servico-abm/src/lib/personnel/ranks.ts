export const personnelRanks = {
  enlisted: [
    "Soldado",
    "Cabo",
    "3º Sargento",
    "2º Sargento",
    "1º Sargento",
    "Sub Tenente",
  ],
  officer: [
    "2º Tenente",
    "1º Tenente",
    "Capitão",
    "Major",
    "Tenente-Coronel",
    "Coronel",
  ],
} as const;

export type PersonnelCategory = keyof typeof personnelRanks;

export function isPersonnelRank(value: string) {
  return Object.values(personnelRanks).some((ranks) =>
    ranks.some((rank) => rank === value),
  );
}
