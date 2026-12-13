import profile from "./profile.json" with { type: "json" };

export const { distanceM, elevationM, ascentM } = profile;
export const total = distanceM.at(-1)!;
export const km = (metres: number) => (metres / 1000).toFixed(2);
const displayedTotal = Number(km(total));

export function routeDistances(metres: number): { travelled: string; remaining: string } {
  const travelled = km(Math.min(total, Math.max(0, metres || 0)));
  // Subtract the displayed values so separate rounding never loses or adds 0.01 km.
  return { travelled, remaining: (displayedTotal - Number(travelled)).toFixed(2) };
}
