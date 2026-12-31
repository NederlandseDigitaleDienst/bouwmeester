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
