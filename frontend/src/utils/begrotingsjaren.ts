/**
 * The years a filter on begrotingsjaar offers, newest first: last year, this
 * year and next year always, so next year can be picked before its first
 * opdracht exists, plus every other year that has opdrachten.
 */
export function begrotingsjaarOptions(years: number[], currentYear: number): number[] {
  return [...new Set([currentYear + 1, currentYear, currentYear - 1, ...years])].sort((a, b) => b - a);
}
