import { mentionToMarkdown, type MentionKind } from '@/utils/mentions';

/*
 * Rows from before the editor wrote markdown hold a TipTap document as JSON.
 * The backend has the same conversion in `core/tiptap_markdown.py`.
 */

export interface TipTapMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface TipTapNode {
  type: string;
  content?: TipTapNode[];
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: TipTapMark[];
}

/** The document, or null for what the editor writes now: markdown or plain text. */
export function parseTipTap(value: string): TipTapNode | null {
  if (!value.trimStart().startsWith('{')) return null;
  try {
    const parsed = JSON.parse(value);
    if (parsed && parsed.type === 'doc') return parsed;
  } catch {
    // Not JSON
  }
  return null;
}

/** Simple heuristic: does the text contain markdown-like formatting? */
export function looksLikeMarkdown(text: string): boolean {
  // Bold (**text** or __text__), italic (*text* or _text_), headers (#), lists (- or *)
  return /\*\*[^*]+\*\*|\*[^*]+\*|^#{1,3}\s|^[-*]\s/m.test(text);
}

/**
 * A link, code or struck text. Not a numbered list, a quote or a rule: those
 * read well as they are, and as markdown a pasted mail loses its line breaks.
 */
const INLINE_MARKDOWN = /\[(?:\\.|[^\]\\])+\]\([^)\n]+\)|`[^`]+`|~~[^~]+~~/;

/**
 * Has to go through the markdown renderer. Wider than `looksLikeMarkdown`, which
 * also decides how an old document is converted and has a twin in the backend.
 */
export function needsMarkdown(text: string): boolean {
  return looksLikeMarkdown(text) || INLINE_MARKDOWN.test(text);
}

/** Text without formatting still holds the backslashes of the editor: `\[intern\]`. */
export function unescapeText(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

/**
 * Extract plain text from a TipTap doc that only has paragraphs with unmarked
 * text nodes.  Returns null if the doc uses any rich features (marks, mentions).
 */
export function extractPlainText(doc: TipTapNode): string | null {
  const lines: string[] = [];
  for (const node of doc.content ?? []) {
    if (node.type !== 'paragraph') return null;
    let line = '';
    for (const child of node.content ?? []) {
      if (child.type !== 'text' || (child.marks && child.marks.length > 0)) return null;
      line += child.text ?? '';
    }
    lines.push(line);
  }
  return lines.join('\n');
}

/** Escaped, so that text stays text; an address stays as it is, or it stops being a link. */
function escapeText(text: string): string {
  return text
    .split(/(https?:\/\/[^\s<>()"'[\]*`\\]+)/)
    .map((part, i) => (i % 2 ? part : part.replace(/[\\*_`[\]]/g, '\\$&')))
    .join('');
}

function escapeHref(href: string): string {
  const cleaned = href.replace(/</g, '%3C').replace(/>/g, '%3E');
  return /[() \t\n]/.test(cleaned) ? `<${cleaned}>` : cleaned;
}

function textToMarkdown({ text = '', marks = [] }: TipTapNode): string {
  const has = (type: string) => marks.some((m) => m.type === type);
  if (has('code')) {
    let fence = '`';
    while (text.includes(fence)) fence += '`';
    const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
    return `${fence}${pad}${text}${pad}${fence}`;
  }
  // `**vet **` is not bold in markdown: the space goes outside.
  const [, before, core, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  if (!core) return text;
  let out = escapeText(core);
  if (has('bold')) out = `**${out}**`;
  if (has('italic')) out = `*${out}*`;
  if (has('strike')) out = `~~${out}~~`;
  const href = marks.find((m) => m.type === 'link')?.attrs?.href;
  if (typeof href === 'string' && href) out = `[${out}](${escapeHref(href)})`;
  return before + out + after;
}

function mentionNode(node: TipTapNode): string {
  const hashtag = node.type === 'hashtagMention';
  const label = String(node.attrs?.label ?? '');
  const kind = (node.attrs?.mentionType as string | undefined) ?? (hashtag ? 'node' : 'person');
  const known = (hashtag ? ['node', 'task'] : ['person', 'organisatie']).includes(kind);
  if (!node.attrs?.id || !known) return `${hashtag ? '#' : '@'}${label}`;
  return mentionToMarkdown(kind as MentionKind, String(node.attrs.id), label);
}

function inline(nodes: TipTapNode[] = []): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return textToMarkdown(node);
      if (node.type === 'mention' || node.type === 'hashtagMention') return mentionNode(node);
      if (node.type === 'hardBreak') return '  \n';
      return inline(node.content);
    })
    .join('');
}

const isList = (node: TipTapNode) => node.type === 'bulletList' || node.type === 'orderedList';

function listItem(item: TipTapNode, marker: string): string {
  const pad = ' '.repeat(marker.length + 1);
  const text = (item.content ?? [])
    .map((child, i) => (i === 0 ? '' : isList(child) ? '\n' : '\n\n') + blocks([child]).join('\n\n'))
    .join('');
  return `${marker} ${text.replace(/\n(?=[^\n])/g, `\n${pad}`)}`;
}

function blocks(nodes: TipTapNode[] = []): string[] {
  return nodes.flatMap((node) => {
    switch (node.type) {
      case 'paragraph':
        return [inline(node.content)];
      case 'heading':
        return [`${'#'.repeat(Math.min(Math.max(Number(node.attrs?.level) || 2, 1), 6))} ${inline(node.content)}`];
      case 'blockquote':
        return [blocks(node.content).join('\n\n').replace(/^/gm, '> ').replace(/^> $/gm, '>')];
      case 'codeBlock':
        return [`\`\`\`${node.attrs?.language ?? ''}\n${(node.content ?? []).map((c) => c.text ?? '').join('')}\n\`\`\``];
      case 'horizontalRule':
        return ['---'];
      case 'bulletList':
      case 'orderedList':
        return [
          (node.content ?? [])
            .map((item, i) => listItem(item, node.type === 'orderedList' ? `${(Number(node.attrs?.start) || 1) + i}.` : '-'))
            .join('\n'),
        ];
      case 'text':
      case 'mention':
      case 'hashtagMention':
        return [inline([node])];
      default:
        // Something unknown: its text still counts.
        return blocks(node.content);
    }
  });
}

/** What to put in the editor: an old document as markdown, anything else as it is. */
export function toMarkdown(value: string): string {
  const doc = parseTipTap(value);
  if (!doc) return value;
  // Someone typed markdown in the old editor, which kept it as plain text.
  const plain = extractPlainText(doc);
  if (plain !== null && looksLikeMarkdown(plain)) return plain.trim();
  return blocks(doc.content).filter((b) => b.trim()).join('\n\n');
}
