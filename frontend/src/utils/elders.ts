/**
 * How many more people are employed here and only work elsewhere. Who also
 * works here is in the number before it, so the two add up.
 */
export function eldersTekst(aantal: number, hier: number): string | null {
  if (aantal <= 0) return null;
  return `${hier > 0 ? 'nog ' : ''}${aantal} in dienst die elders ${aantal === 1 ? 'werkt' : 'werken'}`;
}
