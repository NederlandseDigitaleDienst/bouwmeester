const SUPPORTING_MAX = 160;
/** About two lines on a phone, and one line in a column. */
export const PHONE_MAX = 80;

/** `**` is the cell's bold syntax, so it must not come in with user text. */
export function cellText(text: string): string {
  return text.replace(/\*\*/g, '');
}

/** One line of preview text, cut off where a row would grow too tall. */
export function shorten(text: string, max = SUPPORTING_MAX): string {
  const plain = text.replace(/\s+/g, ' ').trim();
  return plain.length > max ? `${plain.slice(0, max).trimEnd()}…` : plain;
}
