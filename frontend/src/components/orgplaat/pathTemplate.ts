/**
 * Edge path templates: an SVG path with arithmetic over the boxes of the two
 * ends, such as `M{A.x+A.w},{A.y+98} H{B.x+60} V{B.y-2}`.
 *
 * The template comes from the backend, so it is never handed to eval or
 * Function. Inside braces only A./B. fields (x, y, w, h), numbers, + - * /
 * and parentheses are allowed; anything else is a PathTemplateError. Outside
 * braces the text is copied as is, but only characters that can occur in path
 * data are accepted.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class PathTemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathTemplateError';
  }
}

type Expr = (a: Box, b: Box) => number;
type Token =
  | { t: 'num'; v: number }
  | { t: 'ref'; side: 'A' | 'B'; field: keyof Box }
  | { t: 'op'; v: '+' | '-' | '*' | '/' | '(' | ')' };

const FIELDS = new Set(['x', 'y', 'w', 'h']);
/** Path commands, numbers, separators: what may sit outside the braces. */
const LITERAL = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]*$/;

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ') {
      i++;
    } else if ('+-*/()'.includes(c)) {
      out.push({ t: 'op', v: c as '+' });
      i++;
    } else if (/[0-9.]/.test(c)) {
      const m = /^(?:\d+\.?\d*|\.\d+)/.exec(src.slice(i));
      if (!m) throw new PathTemplateError(`Ongeldig getal bij "${src.slice(i)}"`);
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
    } else if ((c === 'A' || c === 'B') && src[i + 1] === '.' && FIELDS.has(src[i + 2] ?? '')) {
      if (/[\w.]/.test(src[i + 3] ?? '')) {
        throw new PathTemplateError(`Onbekend veld bij "${src.slice(i)}"`);
      }
      out.push({ t: 'ref', side: c, field: src[i + 2] as keyof Box });
      i += 3;
    } else {
      throw new PathTemplateError(`Onverwacht teken "${c}" in "${src}"`);
    }
  }
  return out;
}

/** Recursive descent: sum := term (('+'|'-') term)*, term := unary (('*'|'/') unary)*. */
function parse(tokens: Token[], src: string): Expr {
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (v: string) => {
    const t = peek();
    return t?.t === 'op' && t.v === v;
  };

  function primary(): Expr {
    const t = tokens[pos++];
    if (!t) throw new PathTemplateError(`Onvolledige expressie "${src}"`);
    if (t.t === 'num') {
      const v = t.v;
      return () => v;
    }
    if (t.t === 'ref') {
      const { side, field } = t;
      return side === 'A' ? (a) => a[field] : (_a, b) => b[field];
    }
    if (t.v === '(') {
      const inner = sum();
      if (!isOp(')')) throw new PathTemplateError(`Haakje niet gesloten in "${src}"`);
      pos++;
      return inner;
    }
    throw new PathTemplateError(`Onverwacht "${t.v}" in "${src}"`);
  }
  function unary(): Expr {
    if (isOp('-')) {
      pos++;
      const inner = unary();
      return (a, b) => -inner(a, b);
    }
    if (isOp('+')) {
      pos++;
      return unary();
    }
    return primary();
  }
  function term(): Expr {
    let left = unary();
    while (isOp('*') || isOp('/')) {
      const op = (tokens[pos++] as { v: string }).v;
      const l = left;
      const r = unary();
      left = op === '*' ? (a, b) => l(a, b) * r(a, b) : (a, b) => l(a, b) / r(a, b);
    }
    return left;
  }
  function sum(): Expr {
    let left = term();
    while (isOp('+') || isOp('-')) {
      const op = (tokens[pos++] as { v: string }).v;
      const l = left;
      const r = term();
      left = op === '+' ? (a, b) => l(a, b) + r(a, b) : (a, b) => l(a, b) - r(a, b);
    }
    return left;
  }

  const expr = sum();
  if (pos !== tokens.length) throw new PathTemplateError(`Overbodige tekens in "${src}"`);
  return expr;
}

/** A number as path data: at most two decimals, no trailing zeros. */
function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n * 100) / 100);
}

export type CompiledPath = (a: Box, b: Box) => string;

/** Compile a template once; the result is called on every animation frame. */
export function compilePathTemplate(template: string): CompiledPath {
  const parts: (string | Expr)[] = [];
  let i = 0;
  while (i < template.length) {
    const open = template.indexOf('{', i);
    const literal = open < 0 ? template.slice(i) : template.slice(i, open);
    if (literal.includes('}')) throw new PathTemplateError(`Losse "}" in "${template}"`);
    if (!LITERAL.test(literal)) {
      throw new PathTemplateError(`Ongeldige padtekst "${literal}" in "${template}"`);
    }
    if (literal) parts.push(literal);
    if (open < 0) break;
    const close = template.indexOf('}', open);
    if (close < 0) throw new PathTemplateError(`Accolade niet gesloten in "${template}"`);
    const src = template.slice(open + 1, close);
    parts.push(parse(tokenize(src), src));
    i = close + 1;
  }
  return (a, b) => parts.map((p) => (typeof p === 'string' ? p : fmt(p(a, b)))).join('');
}

const cache = new Map<string, CompiledPath | null>();

/**
 * Compiled template from a cache, or null when the template is invalid (the
 * renderer then draws its default connector and warns once).
 */
export function cachedPathTemplate(template: string): CompiledPath | null {
  if (cache.has(template)) return cache.get(template) ?? null;
  let compiled: CompiledPath | null = null;
  try {
    compiled = compilePathTemplate(template);
  } catch (e) {
    console.warn('Orgplaat: ongeldig pad, standaardlijn gebruikt', e);
  }
  cache.set(template, compiled);
  return compiled;
}
