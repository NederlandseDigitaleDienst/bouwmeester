/**
 * The text without its markdown, for a preview or a search. A mention
 * (`[@Naam](user:<id>)`) is a link, so only its name stays.
 */
function markdownToPlain(value: string): string {
  return value
    .replace(/!?\[((?:\\.|[^[\]\\])*)\]\([^()\s]+(?:\s+"[^"]*")?\)/g, '$1')
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+])[ \t]+/gm, '')
    .replace(/(?<!\\)(\*\*|__|~~)(?=\S)(.*?\S)\1/g, '$2')
    .replace(/(?<![\w*\\])([*_])(?=[^\s*_])([^*_\n]*?[^\s*_\\])\1(?![\w*])/g, '$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!~>|])/g, '$1');
}

/**
 * Extract plain text from a rich text field: the markdown the editor stores
 * now, or the TipTap/ProseMirror JSON of older rows.
 */
export function richTextToPlain(value: string | null | undefined): string {
  if (!value) return '';
  try {
    const doc = JSON.parse(value);
    if (doc && doc.type === 'doc') {
      return extractText(doc).trim();
    }
  } catch {
    // Not JSON, so markdown or plain text.
  }
  return markdownToPlain(value);
}

// What stands before a line: a heading, quote, list, check box, or the bar that
// a terminal or mail program draws for a quote and that comes along when copied.
const LINE_START = /^(?:[ \t]*(?:#{1,6}(?=\s)|>|[-*+•](?=\s)|\d{1,3}[.)](?=\s)|\[[ xX]\](?=\s)|[▌▍▎▏▐│┃❘❙❚|]))+[ \t]*/gm;

/**
 * A text in one line, for a row or a preview: no markdown and no line breaks.
 * Not for the question whether a text is empty, since it drops a lone rule.
 */
export function previewText(value: string | null | undefined): string {
  if (!value) return '';
  const old = value.trimStart().startsWith('{"type"');
  const source = old ? richTextToPlain(value) : value;
  const line = source
    .replace(/^[ \t]*(?:```|~~~).*$/gm, '')
    // A rule, the line under a heading, and the line under the head of a table.
    .replace(/^[ \t]*(?:[-*_=][ \t]*){3,}$|^[ \t]*\|?(?:[ \t]*:?-{2,}:?[ \t]*\|)+[ \t:-]*$/gm, '')
    .replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_, cells: string) => cells.split('|').map((c) => c.trim()).filter(Boolean).join(', '))
    .replace(LINE_START, '')
    .replace(/<(https?:\/\/[^\s>]+)>/g, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\\?\s+/g, ' ')
    .trim();
  return old ? line : richTextToPlain(line);
}

interface TipTapNode {
  type: string;
  content?: TipTapNode[];
  text?: string;
  attrs?: Record<string, unknown>;
}

function extractText(node: TipTapNode): string {
  if (node.text) return node.text;
  if (node.type === 'mention' || node.type === 'hashtagMention') {
    const label = node.attrs?.label as string | undefined;
    return label ? `${label}` : '';
  }
  if (!node.content) return '';
  return node.content.map(extractText).join(node.type === 'paragraph' ? ' ' : '');
}
