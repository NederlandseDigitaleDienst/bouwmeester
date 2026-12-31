const SUPPORTING_MAX = 160;

/** `**` is the cell's bold syntax, so it must not come in with user text. */
export function cellText(text: string): string {
  return text.replace(/\*\*/g, '');
}

/** One line of preview text, cut off where a row would grow too tall. */
export function shorten(text: string): string {
  const plain = text.replace(/\s+/g, ' ').trim();
  return plain.length > SUPPORTING_MAX ? `${plain.slice(0, SUPPORTING_MAX).trimEnd()}…` : plain;
}
