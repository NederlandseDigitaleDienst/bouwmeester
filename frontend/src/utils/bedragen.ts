/** Adds up amounts. The API sends decimals as strings, whatever the type says. */
export function somBedragen(values: (number | string | null | undefined)[]): number {
  return values.reduce<number>((sum, value) => sum + (Number(value) || 0), 0);
}
