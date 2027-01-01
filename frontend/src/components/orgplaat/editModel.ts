/**
 * Editing a stored plate: pure functions on its layout, so the editor page
 * only wires pointer and form events to them. Every function returns a new
 * layout and leaves the old one alone, which is what undo keeps.
 */
import type { OrgPlaat, OrgPlaatEdge, OrgPlaatEdgeKind, OrgPlaatNode, OrgPlaatState } from '@/types/orgplaat';

/** A node as stored: the resolved node without person_id, with `ref` instead. */
export type StoredNode = Omit<OrgPlaatNode, 'person_id'> & {
  ref?: string | null;
  /** The box is only a drawing and stands for no eenheid. */
  los?: boolean;
};

export interface StoredLayout {
  nodes: StoredNode[];
  edges: OrgPlaatEdge[];
}

/** GET /api/orgplaten/{slug}/bron */
export interface StoredPlaat {
  id: string;
  slug: string;
  soort: 'gedateerd' | 'scenario';
  peildatum: string | null;
  nav: string;
  titel: string;
  bijschrift: string;
  bijschrift_abd: string | null;
  viewbox_hoogte: number;
  layout: StoredLayout;
  kring_id: string | null;
  volgorde: number;
  bevroren_at: string | null;
  layout_sha256: string;
}

export const GRID = 4;
export const snap = (v: number) => Math.round(v / GRID) * GRID;

export const CONTAINER_KINDS = new Set<OrgPlaatNode['kind']>(['org', 'brand', 'group', 'card']);
export const PERSON_KINDS = new Set<OrgPlaatNode['kind']>(['chip', 'mini']);

export const personIdOf = (n: StoredNode): string | null =>
  n.ref?.startsWith('person:') ? n.ref.slice('person:'.length) : null;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const rect = (st: OrgPlaatState): Rect => ({ x: st[0], y: st[1], w: st[2], h: st[3] });
const inside = (a: Rect, b: Rect) =>
  a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;

/** The node under a point: the top layer first, then the smallest box. */
export function hitTest(nodes: StoredNode[], x: number, y: number): string | null {
  let best: StoredNode | null = null;
  for (const n of nodes) {
    const r = rect(n.st);
    if (x < r.x || y < r.y || x > r.x + r.w || y > r.y + r.h) continue;
    if (!best) {
      best = n;
      continue;
    }
    const layerWins = n.layer === 'top' && best.layer !== 'top';
    const layerLoses = n.layer !== 'top' && best.layer === 'top';
    if (layerWins || (!layerLoses && r.w * r.h < best.st[2] * best.st[3])) best = n;
  }
  return best?.id ?? null;
}

/** Nodes drawn inside a container's box; they move along with it. */
export function contents(nodes: StoredNode[], id: string): string[] {
  const c = nodes.find((n) => n.id === id);
  if (!c || !CONTAINER_KINDS.has(c.kind)) return [];
  const box = rect(c.st);
  return nodes.filter((n) => n.id !== id && inside(rect(n.st), box)).map((n) => n.id);
}

/** The smallest container a node sits in, if any. */
export function containerOf(nodes: StoredNode[], id: string): string | null {
  const n = nodes.find((x) => x.id === id);
  if (!n) return null;
  const r = rect(n.st);
  let best: StoredNode | null = null;
  for (const c of nodes) {
    if (c.id === id || !CONTAINER_KINDS.has(c.kind) || !inside(r, rect(c.st))) continue;
    if (!best || c.st[2] * c.st[3] < best.st[2] * best.st[3]) best = c;
  }
  return best?.id ?? null;
}

const withSt = (n: StoredNode, st: OrgPlaatState): StoredNode => ({ ...n, st });

export function moveNodes(layout: StoredLayout, ids: string[], dx: number, dy: number): StoredLayout {
  if (!dx && !dy) return layout;
  const set = new Set(ids);
  return {
    ...layout,
    nodes: layout.nodes.map((n) => {
      if (!set.has(n.id)) return n;
      const st = [...n.st] as OrgPlaatState;
      st[0] = n.st[0] + dx;
      st[1] = n.st[1] + dy;
      return withSt(n, st);
    }),
  };
}

export function setBox(layout: StoredLayout, id: string, patch: Partial<Rect>): StoredLayout {
  return updateNode(layout, id, (n) => {
    const st = [...n.st] as OrgPlaatState;
    if (patch.x !== undefined) st[0] = patch.x;
    if (patch.y !== undefined) st[1] = patch.y;
    if (patch.w !== undefined) st[2] = Math.max(GRID * 2, patch.w);
    if (patch.h !== undefined) st[3] = Math.max(GRID * 2, patch.h);
    return withSt(n, st);
  });
}

export function updateNode(layout: StoredLayout, id: string, f: (n: StoredNode) => StoredNode): StoredLayout {
  return { ...layout, nodes: layout.nodes.map((n) => (n.id === id ? f(n) : n)) };
}

/** Set a text slot of st (5: sub text, group label or name override; 6: role). */
export function setSt(n: StoredNode, i: 5 | 6, value: string): StoredNode {
  const st = [...n.st] as OrgPlaatState;
  while (st.length <= i) st.push('');
  st[i] = value;
  return withSt(n, st);
}

/** Remove a node and every line that starts or ends at it. */
export function removeNode(layout: StoredLayout, id: string): StoredLayout {
  return {
    nodes: layout.nodes.filter((n) => n.id !== id),
    edges: layout.edges.filter((e) => e.from !== id && e.to !== id),
  };
}

export function addEdge(layout: StoredLayout, from: string, to: string, kind: OrgPlaatEdgeKind): StoredLayout {
  if (from === to || layout.edges.some((e) => e.from === from && e.to === to && e.kind === kind)) return layout;
  return { ...layout, edges: [...layout.edges, { from, to, kind }] };
}

export function removeEdge(layout: StoredLayout, edge: OrgPlaatEdge): StoredLayout {
  return { ...layout, edges: layout.edges.filter((e) => e !== edge) };
}

function newId(taken: Set<string>): string {
  for (;;) {
    const id = `p-${Math.random().toString(36).slice(2, 8)}`;
    if (!taken.has(id)) return id;
  }
}

/**
 * A new chip in a container, below the people already in it and the same
 * size as the last one. The container (and every container around it) grows
 * when the chip does not fit.
 */
export function addPerson(
  layout: StoredLayout,
  containerId: string,
  person?: { id: string; naam: string },
): { layout: StoredLayout; id: string } {
  const c = layout.nodes.find((n) => n.id === containerId);
  if (!c) return { layout, id: '' };
  const box = rect(c.st);
  const ids = new Set(contents(layout.nodes, containerId));
  const people = layout.nodes.filter((n) => ids.has(n.id) && n.kind === 'chip');
  const last = people.reduce<StoredNode | null>((a, n) => (!a || n.st[1] + n.st[3] > a.st[1] + a.st[3] ? n : a), null);
  const gap = 8;
  const w = last ? last.st[2] : Math.min(152, box.w - 24);
  const h = last ? last.st[3] : 48;
  const x = last ? last.st[0] : box.x + 12;
  const y = last ? last.st[1] + last.st[3] + gap : box.y + 36;
  const id = newId(new Set(layout.nodes.map((n) => n.id)));
  const node: StoredNode = {
    id,
    kind: 'chip',
    layer: 'top',
    st: [x, y, w, h, 1, '', ''],
    label: person ? person.naam.split(' ')[0] : 'Nieuw',
    emp: last?.emp ?? 'ext',
    ...(person ? { ref: `person:${person.id}` } : {}),
  };
  let nodes = [...layout.nodes, node];
  // grow the containers around the new chip until it fits
  const bottom = y + h + 12;
  nodes = nodes.map((n) => {
    if (!CONTAINER_KINDS.has(n.kind) || n.id === id) return n;
    const r = rect(n.st);
    const holds = n.id === containerId || inside(box, r);
    if (!holds || r.y + r.h >= bottom) return n;
    const st = [...n.st] as OrgPlaatState;
    st[3] = bottom - r.y + (n.id === containerId ? 0 : 12);
    return withSt(n, st);
  });
  return { layout: { ...layout, nodes }, id };
}

/** Lowest point of the drawing, for a plate that has to grow. */
export function bottomOf(layout: StoredLayout): number {
  return layout.nodes.reduce((m, n) => Math.max(m, n.st[1] + n.st[3]), 0);
}

const firstName = (naam: string | undefined) => (naam ? naam.split(' ')[0] : undefined);

/**
 * The stored plate in the shape the renderer draws. A linked name comes from
 * the resolved plate when the link did not change, otherwise the first name
 * of the person picked.
 */
export function toDisplay(
  stored: StoredPlaat,
  resolved: OrgPlaat | undefined,
  people: Map<string, string>,
): OrgPlaat {
  const byId = new Map((resolved?.nodes ?? []).map((n) => [n.id, n]));
  const nodes: OrgPlaatNode[] = stored.layout.nodes.map(({ ref: _ref, ...n }) => {
    const pid = personIdOf({ ...n, ref: _ref });
    if (!pid) return { ...n, person_id: null };
    const r = byId.get(n.id);
    const label = r && r.person_id === pid ? r.label : firstName(people.get(pid)) ?? n.label;
    return { ...n, label, person_id: pid };
  });
  return {
    id: stored.id,
    slug: stored.slug,
    soort: stored.soort,
    peildatum: stored.peildatum,
    nav: stored.nav,
    titel: stored.titel,
    bijschrift: stored.bijschrift,
    bijschrift_abd: stored.bijschrift_abd,
    viewbox_hoogte: stored.viewbox_hoogte,
    bevroren_at: stored.bevroren_at,
    nodes,
    edges: stored.layout.edges,
    zonder_plek: resolved?.zonder_plek ?? [],
  };
}

/** A short name for a node, for lists and the panel title. */
export function nodeName(n: StoredNode, display?: OrgPlaatNode): string {
  if (n.kind === 'group') return (typeof n.st[5] === 'string' && n.st[5]) || n.id;
  if (n.kind === 'card') return (n.lines ?? []).join(' ') || n.id;
  return display?.label || n.label || n.id;
}
