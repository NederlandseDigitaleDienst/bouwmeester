/**
 * The plate renderer: plain DOM on one SVG element, outside React.
 *
 * One SVG group per node id and one path per edge key, across all plates. Going
 * to another plate does not rebuild anything: boxes are interpolated from where
 * they are to where they go, nodes that exist on one side only fade in or out
 * in place, and texts that change cross-fade halfway. React owns the choices
 * (plate, Namen, search); this module owns the frames.
 *
 * Styles live in orgplaat.css; the class names set here are the contract.
 */
import type { OrgPlaatNode, OrgPlaatState } from '@/types/orgplaat';
import {
  EMP,
  box,
  st5,
  st6,
  summaryGroups,
  type FullBox,
  type Namen,
  type Plate,
  type PlateEdge,
} from './model';
import { cachedPathTemplate, type Box } from './pathTemplate';

const NS = 'http://www.w3.org/2000/svg';
export const PLATE_WIDTH = 1200;
const EDGE_KINDS = ['opdracht', 'geld', 'geld2', 'sturing'];
const DURATION = 1100;
/** Every name without a role is this high. */
const SMALL_HEIGHT = 22;

function el(tag: string, attrs: Record<string, string | number>, parent?: Element): SVGElement {
  const e = document.createElementNS(NS, tag) as SVGElement;
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  if (parent) parent.appendChild(e);
  return e;
}

interface NodeView {
  id: string;
  kind: OrgPlaatNode['kind'];
  g: SVGGElement;
  rect: SVGElement;
  lbl?: SVGElement;
  sub?: SVGElement;
  cls?: SVGElement[];
  cl?: SVGElement;
  dot?: SVGElement;
  role?: SVGElement;
  /** The box drawn on the last frame, null when hidden. */
  box: FullBox | null;
  /** The node as last seen, for a plate where it is missing. */
  last?: OrgPlaatNode;
  baseClass: string;
  hit: boolean;
  /** The person to open from here, while the name is shown. */
  person?: string | null;
  _sub?: string;
  /** Lines of the sub text that are there only because it was too wide. */
  subMore?: number;
  _role?: string;
  _lines?: string;
}

interface EdgeView {
  path: SVGElement;
  text: SVGElement;
}

/** A node state with opacity 0: the start or end of a fade. */
const hid = (s: OrgPlaatState): OrgPlaatState =>
  [s[0], s[1], s[2], s[3], 0, ...(s.slice(5) as (string | Record<string, unknown>)[])];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const snapshot = (p: Plate) => Object.fromEntries(p.nodes.map((e) => [e.id, box(e.st)]));

function hasDash(s: OrgPlaatState): boolean {
  const extra = s[6];
  return typeof extra === 'object' && extra !== null && !!(extra as { dash?: unknown }).dash;
}

/** Where a default connector leaves box a and enters box b. */
function anchors(a: Box, b: Box) {
  const m = 14;
  if (b.y >= a.y + a.h - 1 || a.y >= b.y + b.h - 1) {
    const down = b.y >= a.y + a.h - 1;
    const lo = Math.max(a.x, b.x);
    const hi = Math.min(a.x + a.w, b.x + b.w);
    let sx: number;
    let ex: number;
    if (hi - lo > 24) {
      sx = ex = (lo + hi) / 2;
    } else {
      sx = clamp(b.x + b.w / 2, a.x + m, a.x + a.w - m);
      ex = clamp(sx, b.x + m, b.x + b.w - m);
    }
    return { sx, sy: down ? a.y + a.h : a.y, ex, ey: down ? b.y : b.y + b.h, vert: true };
  }
  const right = b.x >= a.x + a.w - 1;
  const lo = Math.max(a.y, b.y);
  const hi = Math.min(a.y + a.h, b.y + b.h);
  const y = hi - lo > 10 ? (lo + hi) / 2 : a.y + a.h / 2;
  return { sx: right ? a.x + a.w : a.x, sy: y, ex: right ? b.x : b.x + b.w, ey: y, vert: false };
}

/** The connector a line gets without a path of its own, ending just before the box. */
export function defaultPath(a: Box, b: Box) {
  const an = anchors(a, b);
  const ey = an.vert ? (an.ey > an.sy ? an.ey - 2 : an.ey + 2) : an.ey;
  const ex = an.vert ? an.ex : an.ex > an.sx ? an.ex - 2 : an.ex + 2;
  let d: string;
  if (an.vert) {
    const dy = (ey - an.sy) / 2;
    d = `M${an.sx},${an.sy} C${an.sx},${an.sy + dy} ${ex},${ey - dy} ${ex},${ey}`;
  } else {
    const dx = (ex - an.sx) / 2;
    d = `M${an.sx},${an.sy} C${an.sx + dx},${an.sy} ${ex - dx},${ey} ${ex},${ey}`;
  }
  return { an, ex, ey, d };
}

/** One line on the plate; `more` when it goes on from the line before only because that was full. */
interface Line {
  text: string;
  more: boolean;
}

/**
 * Break every line of a text that is wider than `max`, between words. Measured
 * in `probe`, an element with the style of the text; it is left empty.
 */
function wrapLines(probe: SVGElement, lines: string[], max: number): Line[] {
  const t = el('tspan', {}, probe) as SVGTSpanElement;
  const width = (text: string) => {
    t.textContent = text;
    // jsdom has no text layout; the estimate only matters there
    return typeof t.getComputedTextLength === 'function' ? t.getComputedTextLength() : text.length * 7;
  };
  const out: Line[] = [];
  for (const line of lines) {
    if (width(line) <= max) {
      out.push({ text: line, more: false });
      continue;
    }
    let cur = '';
    let more = false;
    for (const word of line.split(' ')) {
      const next = cur ? `${cur} ${word}` : word;
      if (cur && width(next) > max) {
        out.push({ text: cur, more });
        more = true;
        cur = word;
      } else cur = next;
    }
    out.push({ text: cur, more });
  }
  t.remove();
  return out;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export class OrgPlaatRenderer {
  readonly svg: SVGSVGElement;
  private readonly L: { org: SVGElement; edge: SVGElement; top: SVGElement; sum: SVGElement };
  private readonly nodes = new Map<string, NodeView>();
  private readonly edges = new Map<string, EdgeView>();
  private plates: Plate[] = [];
  private cur: Record<string, FullBox> = {};
  private curIdx = -1;
  private raf = 0;
  private names: Namen = 'alle';

  /** Tells when the plate gets a size: until then every text measures 0 wide. */
  private readonly sized?: ResizeObserver;
  private hasSize = false;

  constructor(svg: SVGSVGElement) {
    this.svg = svg;
    svg.replaceChildren();
    document.fonts?.addEventListener?.('loadingdone', this.remeasure);
    if (typeof ResizeObserver === 'function') {
      this.sized = new ResizeObserver(([entry]) => {
        const has = entry.contentRect.width > 0;
        if (has && !this.hasSize) this.remeasure();
        this.hasSize = has;
      });
      this.sized.observe(svg);
    }
    svg.setAttribute('viewBox', `0 0 ${PLATE_WIDTH} 750`);
    const defs = el('defs', {}, svg);
    // all arrowheads the same size, whatever the stroke width
    for (const k of EDGE_KINDS) {
      const m = el(
        'marker',
        {
          id: `orgplaat-a-${k}`,
          viewBox: '0 0 10 10',
          refX: 9,
          refY: 5,
          markerUnits: 'userSpaceOnUse',
          markerWidth: 14,
          markerHeight: 14,
          orient: 'auto-start-reverse',
        },
        defs,
      );
      el('path', { class: `m-${k}`, d: 'M0,0 L10,5 L0,10 z' }, m);
    }
    this.L = {
      org: el('g', {}, svg),
      edge: el('g', { class: 'edges' }, svg),
      top: el('g', {}, svg),
      sum: el('g', { class: 'sums' }, svg),
    };
  }

  /** Load (or reload) the plates. Creates views for ids and edges not seen before. */
  setPlates(plates: Plate[]): void {
    this.plates = plates;
    for (const p of plates) {
      for (const e of p.nodes) if (!this.nodes.has(e.id)) this.nodes.set(e.id, this.makeNode(e));
      for (const e of p.edges) {
        if (this.edges.has(e.key)) continue;
        this.edges.set(e.key, {
          path: el('path', { class: `edge k-${e.kind}`, 'marker-end': `url(#orgplaat-a-${e.kind})` }, this.L.edge),
          text: el('text', { class: `elabel k-${e.kind}`, 'text-anchor': 'middle' }, this.L.edge),
        });
      }
    }
    if (this.curIdx >= 0 && this.curIdx < plates.length) this.jump(this.curIdx);
    else this.curIdx = -1;
  }

  get index(): number {
    return this.curIdx;
  }

  /** Show plate i, animated from the current one unless asked (or the user prefers) not to. */
  go(i: number, animate = true): void {
    if (i < 0 || i >= this.plates.length) return;
    if (this.curIdx < 0 || i === this.curIdx || !animate || prefersReducedMotion()) {
      this.jump(i);
      return;
    }
    const A = this.plates[this.curIdx];
    const B = this.plates[i];
    const from = this.cur;
    const to = snapshot(B);
    this.curIdx = i;
    this.order(A, B);
    const vA = Number(this.svg.getAttribute('viewBox')?.split(' ')[3]) || B.meta.viewbox_hoogte;
    const vB = B.meta.viewbox_hoogte;
    cancelAnimationFrame(this.raf);
    // missing on one side: appear or disappear in place
    const ids = new Set([...Object.keys(from), ...Object.keys(to)]);
    const start: Record<string, FullBox> = {};
    const end: Record<string, FullBox> = {};
    ids.forEach((id) => {
      start[id] = from[id] ?? { ...to[id], o: 0 };
      end[id] = to[id] ?? { ...from[id], o: 0 };
    });
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / DURATION);
      const k = ease(t);
      const cur: Record<string, FullBox> = {};
      ids.forEach((id) => {
        const a = start[id];
        const b = end[id];
        cur[id] = { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), w: lerp(a.w, b.w, k), h: lerp(a.h, b.h, k), o: lerp(a.o, b.o, k) };
      });
      this.cur = cur;
      this.render(cur, A, B, k);
      this.svg.setAttribute('viewBox', `0 0 ${PLATE_WIDTH} ${lerp(vA, vB, k)}`);
      if (t < 1) this.raf = requestAnimationFrame(step);
      else this.cur = to;
    };
    this.raf = requestAnimationFrame(step);
  }

  /** Show plate i at once. */
  private jump(i: number): void {
    cancelAnimationFrame(this.raf);
    const P = this.plates[i];
    this.curIdx = i;
    this.cur = snapshot(P);
    this.order(P, P);
    this.render(this.cur, P, P, 1);
    this.svg.setAttribute('viewBox', `0 0 ${PLATE_WIDTH} ${P.meta.viewbox_hoogte}`);
  }

  setNames(names: Namen): void {
    if (names === this.names) return;
    this.names = names;
    if (this.curIdx >= 0) {
      const P = this.plates[this.curIdx];
      cancelAnimationFrame(this.raf);
      this.cur = snapshot(P);
      this.render(this.cur, P, P, 1);
      this.svg.setAttribute('viewBox', `0 0 ${PLATE_WIDTH} ${P.meta.viewbox_hoogte}`);
    }
  }

  /** Search: hits keep full strength with an accent edge, the rest fades. null = no search. */
  setHits(ids: string[] | null): void {
    this.svg.classList.toggle('searching', ids !== null);
    const set = new Set(ids ?? []);
    this.nodes.forEach((n) => {
      const hit = set.has(n.id);
      if (hit !== n.hit) {
        n.hit = hit;
        this.applyClass(n);
      }
    });
  }

  /** Bring the topmost hit into view when it is off screen. */
  scrollToFirstHit(): void {
    const hits = [...this.nodes.values()].filter((n) => n.hit && n.box);
    if (!hits.length) return;
    const g = hits.sort((a, b) => (a.box?.y ?? 0) - (b.box?.y ?? 0))[0].g;
    const rc = g.getBoundingClientRect();
    if (rc.top < 0 || rc.bottom > window.innerHeight) g.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }

  /**
   * The person whose name stands at `target`, when it is linked. A hidden name
   * (Namen = ABD) gives nothing: then the plate does not say who it is.
   */
  personAt(target: Element): string | null {
    const g = target.closest('g');
    for (const n of this.nodes.values()) if (n.g === g) return n.person ?? null;
    return null;
  }

  /** The eenheid whose box stands at `target`, when it stands for one. */
  eenheidAt(target: Element): string | null {
    const g = target.closest('g');
    for (const n of this.nodes.values()) if (n.g === g) return n.last?.eenheid_id ?? null;
    return null;
  }

  destroy(): void {
    document.fonts?.removeEventListener?.('loadingdone', this.remeasure);
    this.sized?.disconnect();
    cancelAnimationFrame(this.raf);
  }

  private applyClass(n: NodeView): void {
    n.g.setAttribute('class', n.baseClass + (n.hit ? ' hit' : ''));
  }

  private setBaseClass(n: NodeView, cls: string): void {
    if (n.baseClass === cls) return;
    n.baseClass = cls;
    this.applyClass(n);
  }

  private makeNode(e: OrgPlaatNode): NodeView {
    const layer = e.layer === 'org' ? this.L.org : this.L.top;
    const g = el('g', {}, layer) as SVGGElement;
    const n: NodeView = { id: e.id, kind: e.kind, g, rect: el('rect', { class: 'box' }, g), box: null, baseClass: '', hit: false };
    if (e.kind === 'org' || e.kind === 'brand') {
      n.lbl = el('text', { class: 'lbl' }, g);
      n.sub = el('text', { class: 'sub' }, g);
    } else if (e.kind === 'group') {
      n.lbl = el('text', { class: 'glbl' }, g);
    } else if (e.kind === 'card') {
      n.cls = [];
      n.sub = el('text', { class: 'sub', 'text-anchor': 'middle' }, g);
    } else if (e.kind === 'chip') {
      n.dot = el('circle', { r: 5 }, g);
      n.cl = el('text', { class: 'cl' }, g);
      n.role = el('text', { class: 'role' }, g);
    } else if (e.kind === 'mini') {
      n.dot = el('circle', { r: 3.5 }, g);
      n.cl = el('text', { class: 'cl' }, g);
    } else {
      n.cl = el('text', { class: 'cl', 'text-anchor': 'middle' }, g);
    }
    return n;
  }

  /** Paint order follows the plates, the target last. */
  private order(A: Plate, B: Plate): void {
    for (const p of [A, B]) {
      for (const e of p.nodes) {
        const g = this.nodes.get(e.id)?.g;
        g?.parentNode?.appendChild(g);
      }
      for (const e of p.edges) {
        const x = this.edges.get(e.key);
        if (!x) continue;
        this.L.edge.appendChild(x.path);
        this.L.edge.appendChild(x.text);
      }
    }
  }

  private setSub(n: NodeView, text: string, max: number): void {
    const sub = n.sub;
    const key = `${max}|${text}`;
    if (!sub || n._sub === key) return;
    n._sub = key;
    sub.replaceChildren();
    const lines = wrapLines(sub, text.split('\n'), max);
    n.subMore = lines.filter((l) => l.more).length;
    lines.forEach((line, i) => {
      const t = el('tspan', { dy: i ? 16 : 0 }, sub);
      t.textContent = line.text;
    });
  }

  private readonly fitted = new WeakMap<SVGElement, string>();

  /** Keep what is written in `t` within `max`: smaller when a line of it is wider. */
  private fit(t: SVGElement | undefined, text: string, max: number): void {
    const key = `${max}|${text}`;
    if (!t || this.fitted.get(t) === key) return;
    this.fitted.set(t, key);
    t.style.fontSize = '';
    const lines = t.childElementCount ? [...t.children] : [t];
    const w = Math.max(
      ...lines.map((l) => {
        const line = l as SVGTextContentElement;
        // jsdom has no text layout
        return typeof line.getComputedTextLength === 'function' ? line.getComputedTextLength() : 0;
      }),
    );
    if (w > max && max > 0) t.style.fontSize = `${Math.max(8, (parseFloat(getComputedStyle(t).fontSize) || 13) * (max / w)).toFixed(1)}px`;
  }

  /** The font or the size of the plate came in after the first drawing: what was measured before is off. */
  private readonly remeasure = () => {
    this.nodes.forEach((n) => {
      n._sub = undefined;
      n._lines = undefined;
      for (const t of [n.lbl, n.cl, n.role]) if (t) this.fitted.delete(t);
    });
    // A running animation draws the next frame by itself.
    const P = this.plates[this.curIdx];
    if (P && this.svg.getAttribute('viewBox')?.split(' ')[3] === String(P.meta.viewbox_hoogte)) this.render(this.cur, P, P, 1);
  };

  private render(boxes: Record<string, FullBox>, A: Plate, B: Plate, t: number): void {
    const late = t >= 0.5;
    const fade = A === B ? 1 : Math.abs(1 - 2 * t);
    const names = this.names;
    const anon = names !== 'alle';

    this.nodes.forEach((n) => {
      const b = boxes[n.id];
      if (!b || b.o < 0.01) {
        n.g.style.display = 'none';
        n.box = b ?? null;
        if (!b) return;
      } else {
        const counted = names === 'aantallen' && (n.kind === 'chip' || n.kind === 'mini');
        const eSelf = B.map[n.id] ?? A.map[n.id] ?? n.last;
        n.g.style.display = counted && !eSelf?.abd ? 'none' : '';
      }
      n.box = b;
      const eA = A.map[n.id] ?? B.map[n.id] ?? n.last;
      const eB = B.map[n.id] ?? A.map[n.id] ?? n.last;
      if (!eA || !eB) {
        n.g.style.display = 'none';
        return;
      }
      n.last = eB;
      n.g.setAttribute('opacity', b.o.toFixed(3));
      const r = n.rect;
      r.setAttribute('x', String(b.x));
      r.setAttribute('y', String(b.y));
      r.setAttribute('width', String(Math.max(0, b.w)));
      r.setAttribute('height', String(Math.max(0, b.h)));
      const sA = A.map[n.id]?.st ?? hid(eB.st);
      const sB = B.map[n.id]?.st ?? hid(eA.st);
      const s = late ? sB : sA;
      const m = late ? eB : eA;
      const person = m.person_id && (!anon || m.abd) && m.label && m.label !== '-' ? m.person_id : null;
      if (person || m.eenheid_id ? !n.g.hasAttribute('cursor') : n.g.hasAttribute('cursor')) {
        if (person || m.eenheid_id) n.g.setAttribute('cursor', 'pointer');
        else n.g.removeAttribute('cursor');
      }
      n.person = person;
      const sameSub = st5(sA) === st5(sB);

      if (n.kind === 'org' || n.kind === 'brand') {
        this.setBaseClass(n, `org t-${m.tone ?? ''}${m.extra ? ' ' + m.extra : ''}`);
        r.setAttribute('rx', n.kind === 'brand' ? '6' : '10');
        r.setAttribute('stroke-dasharray', hasDash(s) ? '7 5' : 'none');
        const big = n.kind === 'org';
        const px = b.x + (big ? 18 : 16);
        n.lbl!.textContent = m.label ?? '';
        n.lbl!.setAttribute('x', String(px));
        n.lbl!.setAttribute('y', String(b.y + (big ? 32 : 26)));
        this.setSub(n, st5(s), s[2] - (px - b.x) - 4);
        n.sub!.setAttribute('x', String(px));
        n.sub!.setAttribute('y', String(b.y + (big ? 54 : 45)));
        n.sub!.querySelectorAll('tspan').forEach((ts) => ts.setAttribute('x', String(px)));
        n.sub!.setAttribute('opacity', String(sameSub ? 1 : fade));
      } else if (n.kind === 'group') {
        this.setBaseClass(n, `group g-${m.tone ?? ''}`);
        r.setAttribute('rx', '8');
        r.setAttribute('stroke-dasharray', m.dash ? '2 4' : 'none');
        n.lbl!.textContent = st5(s);
        this.fit(n.lbl, st5(s), s[2] - 28);
        n.lbl!.setAttribute('x', String(b.x + 14));
        n.lbl!.setAttribute('y', String(b.y + 21));
        n.lbl!.setAttribute('opacity', String(sameSub ? 1 : fade));
      } else if (n.kind === 'card') {
        this.setBaseClass(n, 'card' + (m.extra ? ' ' + m.extra : ''));
        r.setAttribute('rx', '6');
        r.setAttribute('stroke-dasharray', m.dashed ? '6 4' : 'none');
        const lines = m.lines ?? [];
        const max = s[2] - 8;
        const key = `${max}|${lines.join('\n')}`;
        if (n._lines !== key) {
          n._lines = key;
          n.cls!.forEach((c) => c.remove());
          const probe = el('text', { class: 'cl' }, n.g);
          const wrapped = wrapLines(probe, lines, max);
          probe.remove();
          n.cls = wrapped.map((line) => {
            const x = el('text', { class: 'cl', 'text-anchor': 'middle' });
            n.g.insertBefore(x, n.sub!);
            x.textContent = line.text;
            return x;
          });
        }
        this.setSub(n, st5(s), max);
        const subUp = 16 * (n.subMore ?? 0);
        const mx = b.x + b.w / 2;
        const one = n.cls!.length === 1;
        const tall = b.h > 90;
        n.cls!.forEach((c, i) => {
          c.setAttribute('x', String(mx));
          c.setAttribute('y', String(b.y + (tall || subUp ? 22 : one ? 34 : 25) + i * 18));
        });
        n.sub!.setAttribute('x', String(mx));
        n.sub!.setAttribute('y', String(tall ? b.y + 22 + 18 * (n.cls!.length - 1) + 17 : b.y + b.h - 11 - subUp));
        n.sub!.querySelectorAll('tspan').forEach((ts) => ts.setAttribute('x', String(mx)));
        n.sub!.setAttribute('opacity', String(sameSub ? 1 : fade));
      } else if (n.kind === 'chip') {
        // Without a role a name is small, like the others in its team.
        const small = !st6(s);
        const tx = b.x + (small ? 18 : 30);
        this.setBaseClass(n, small ? 'mini' : 'chip');
        // and as high as they are, whatever room it was given.
        const ph = small ? Math.min(b.h, SMALL_HEIGHT) : b.h;
        r.setAttribute('y', String(b.y + (b.h - ph) / 2));
        r.setAttribute('height', String(ph));
        r.setAttribute('rx', String(small ? ph / 2 : Math.min(b.h / 2, 17)));
        n.dot!.setAttribute('r', small ? '3.5' : '5');
        n.dot!.setAttribute('cx', String(b.x + (small ? 10 : 17)));
        n.dot!.setAttribute('cy', String(b.y + b.h / 2));
        n.dot!.setAttribute('class', 'e-' + (m.emp ?? 'ext'));
        let name = anon && !m.abd ? '' : st5(s) || m.label || '';
        if (name === '-') name = '';
        const role = st6(s);
        const nameA = st5(sA) || eA.label || '';
        const nameB = st5(sB) || eB.label || '';
        const roleEl = n.role!;
        n.cl!.textContent = name;
        if (n._role !== role) {
          n._role = role;
          roleEl.replaceChildren();
          if (role)
            role.split('\n').forEach((text, i) => {
              const ts = el('tspan', { dy: i ? 13 : 0 }, roleEl);
              ts.textContent = text;
            });
        }
        const room = s[2] - (small ? 18 : 30) - 8;
        this.fit(n.cl, `${small}${name}`, room);
        this.fit(roleEl, role, room);
        const rl = role ? role.split('\n').length : 0;
        n.cl!.setAttribute('opacity', String(nameA === nameB ? 1 : fade));
        roleEl.setAttribute('opacity', String(st6(sA) === st6(sB) ? 1 : fade));
        n.cl!.setAttribute('x', String(tx));
        roleEl.setAttribute('x', String(tx));
        roleEl.querySelectorAll('tspan').forEach((ts) => ts.setAttribute('x', String(tx)));
        if (!name && role) roleEl.setAttribute('y', String(b.y + b.h / 2 + 4 - (rl - 1) * 6.5));
        else if (rl > 1) {
          n.cl!.setAttribute('y', String(b.y + b.h / 2 - (rl * 13) / 2 + 2));
          roleEl.setAttribute('y', String(b.y + b.h / 2 - (rl * 13) / 2 + 17));
        } else if (role) {
          n.cl!.setAttribute('y', String(b.y + b.h / 2 - 3));
          roleEl.setAttribute('y', String(b.y + b.h / 2 + 13));
        } else n.cl!.setAttribute('y', String(b.y + b.h / 2 + 4));
      } else if (n.kind === 'mini') {
        this.setBaseClass(n, 'mini');
        r.setAttribute('rx', String(b.h / 2));
        n.dot!.setAttribute('cx', String(b.x + 10));
        n.dot!.setAttribute('cy', String(b.y + b.h / 2));
        n.dot!.setAttribute('class', 'e-' + (m.emp ?? 'ext'));
        n.cl!.textContent = anon && !m.abd ? '' : (m.label ?? '');
        this.fit(n.cl, n.cl!.textContent, s[2] - 26);
        n.cl!.setAttribute('x', String(b.x + 18));
        n.cl!.setAttribute('y', String(b.y + b.h / 2 + 4));
      } else {
        this.setBaseClass(n, 'money' + (m.extra ? ' ' + m.extra : ''));
        r.setAttribute('rx', String(b.h / 2));
        n.cl!.textContent = m.label ?? '';
        n.cl!.setAttribute('x', String(b.x + b.w / 2));
        n.cl!.setAttribute('y', String(b.y + b.h / 2 + 5));
      }
    });

    this.edges.forEach((x, key) => {
      const a = A.emap[key];
      const bb = B.emap[key];
      const e: PlateEdge | undefined = bb ?? a;
      const o = lerp(a ? 1 : 0, bb ? 1 : 0, t);
      const FA = e && this.nodes.get(e.from)?.box;
      const FB = e && this.nodes.get(e.to)?.box;
      if (o < 0.01 || !e || !FA || !FB) {
        x.path.style.display = x.text.style.display = 'none';
        return;
      }
      x.path.style.display = x.text.style.display = '';
      const { an, ex, ey, d: standaard } = defaultPath(FA, FB);
      const custom = e.path ? cachedPathTemplate(e.path) : null;
      const d = custom ? custom(FA, FB) : standaard;
      x.path.setAttribute('d', d);
      x.path.setAttribute('opacity', o.toFixed(3));
      const labA = a?.label ?? '';
      const labB = bb?.label ?? '';
      const lab = late ? labB : labA;
      x.text.textContent = lab;
      if (lab) {
        const mx = (an.sx + ex) / 2;
        const my = (an.sy + ey) / 2;
        x.text.setAttribute('x', String(an.vert ? mx + 10 : mx));
        x.text.setAttribute('y', String(an.vert ? my + 4 : my - 8));
        x.text.setAttribute('text-anchor', an.vert ? 'start' : 'middle');
        x.text.setAttribute('opacity', (o * (labA === labB ? 1 : fade)).toFixed(3));
      }
    });

    this.drawSummary(t >= 1 ? B : null);
  }

  /** Aantallen: per box, one pill per employer at the spot of its first person. */
  private drawSummary(plate: Plate | null): void {
    const L = this.L.sum;
    L.replaceChildren();
    if (!plate || this.names !== 'aantallen') return;
    for (const g of summaryGroups(plate)) {
      let x = g.first.x;
      let y = g.first.y;
      const right = g.box.x + g.box.w - 8;
      for (const [emp, n] of g.counts) {
        const s = el('g', { class: 'sum' }, L);
        const r = el('rect', { rx: 13, height: 26 }, s);
        const d = el('circle', { r: 5, class: 'e-' + emp }, s);
        const text = el('text', {}, s) as SVGTextElement;
        text.textContent = `${n} × ${EMP[emp] ?? emp}`;
        // jsdom has no text layout; the estimate only matters there
        const len =
          typeof text.getComputedTextLength === 'function' ? text.getComputedTextLength() : text.textContent.length * 7;
        const w = len + 40;
        if (x + w > right && x > g.first.x) {
          x = g.first.x;
          y += 32;
        }
        r.setAttribute('x', String(x));
        r.setAttribute('y', String(y));
        r.setAttribute('width', String(w));
        d.setAttribute('cx', String(x + 15));
        d.setAttribute('cy', String(y + 13));
        text.setAttribute('x', String(x + 27));
        text.setAttribute('y', String(y + 18));
        x += w + 6;
      }
    }
  }
}
