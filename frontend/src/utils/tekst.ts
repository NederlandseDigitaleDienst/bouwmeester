/** "a", "a en b", "a, b en c"; a name that comes twice once. */
export const opsomming = (namen: string[]): string => new Intl.ListFormat('nl').format([...new Set(namen)]);

/**
 * The start of a longer text, for a preview in a card or a result row.
 *
 * Cuts the text itself, at a word, instead of hiding overflow with CSS: no
 * design-system component clamps lines, and this way a screen reader gets the
 * same preview as everyone else.
 */
export function kort(tekst: string, max?: number): string;
export function kort(tekst: string | null | undefined, max?: number): string | null | undefined;
export function kort(tekst: string | null | undefined, max = 160): string | null | undefined {
  if (!tekst || tekst.length <= max) return tekst;
  const stuk = tekst.slice(0, max + 1);
  const spatie = stuk.lastIndexOf(' ');
  return `${stuk.slice(0, spatie > max / 2 ? spatie : max).trimEnd()}…`;
}
