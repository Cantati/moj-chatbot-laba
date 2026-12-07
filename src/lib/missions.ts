export type MissionStatus = "available" | "planned";

export const missionRegistry: { id: string; title: string; description: string; status: MissionStatus }[] = [
  { id: "raport", title: "Raport", description: "Przygotuj raport na wybrany temat na podstawie wyszukiwania internetowego.", status: "available" },
  { id: "porownanie-firm", title: "Porównanie trzech firm", description: "Porównaj trzy firmy według wybranych kryteriów i źródeł.", status: "available" },
  { id: "meeting-intelligence", title: "Meeting Intelligence", description: "Uporządkuj notatki, decyzje i działania po spotkaniu.", status: "available" },
] as const;
