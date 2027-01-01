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
  /**
   * What the boxes stand for, on the plate that follows the organisation; null
   * on a plate that stands still. With `mensen` the people in it come along.
   */
  vakken?: Record<string, { soort: 'eenheid' | 'svb'; id: string; mensen: boolean }> | null;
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

/**
 * The eenheid someone stands in, when it fills itself: then the organisation
 * says who is there, and the plate only where the name is drawn.
 */
export function livingIn(plaat: StoredPlaat, id: string): string | null {
  const n = plaat.layout.nodes.find((x) => x.id === id);
  if (!n || !personIdOf(n) || !plaat.vakken) return null;
  const around = plaat.layout.nodes
    .filter((c) => plaat.vakken?.[c.id] && c.id !== id && inside(rect(n.st), rect(c.st)))
    .sort((a, b) => a.st[2] * a.st[3] - b.st[2] * b.st[3])[0];
  return around && plaat.vakken[around.id].mensen ? around.id : null;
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

function newId(taken: Set<string>, prefix = 'p'): string {
  for (;;) {
    const id = `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
    if (!taken.has(id)) return id;
  }
}

/** Make a container, and every container around it, tall enough to reach `bottom`. */
function growAround(nodes: StoredNode[], containerId: string, bottom: number, newNodeId: string): StoredNode[] {
  const c = nodes.find((n) => n.id === containerId);
  if (!c) return nodes;
  const box = rect(c.st);
  return nodes.map((n) => {
    if (!CONTAINER_KINDS.has(n.kind) || n.id === newNodeId) return n;
    const r = rect(n.st);
    const holds = n.id === containerId || inside(box, r);
    if (!holds || r.y + r.h >= bottom) return n;
    const st = [...n.st] as OrgPlaatState;
    st[3] = bottom - r.y + (n.id === containerId ? 0 : 12);
    return withSt(n, st);
  });
}

const GROUP_TONES: Record<string, string> = { bzk: 'bzk', ezk: 'ezk', nldd: 'ezk' };

/**
 * A new group or card: below everything in the container picked, or without
 * one below the whole drawing. What is around it grows along.
 */
export function addBox(
  layout: StoredLayout,
  kind: 'group' | 'card',
  containerId: string | null,
): { layout: StoredLayout; id: string } {
  const c = containerId ? layout.nodes.find((n) => n.id === containerId) : undefined;
  const h = kind === 'group' ? 120 : 72;
  let x = 40;
  let y = snap(bottomOf(layout) + 20);
  let w = 320;
  if (c) {
    const box = rect(c.st);
    const ids = new Set(contents(layout.nodes, c.id));
    const lowest = layout.nodes.reduce((m, n) => (ids.has(n.id) ? Math.max(m, n.st[1] + n.st[3]) : m), 0);
    x = box.x + 12;
    w = Math.max(GRID * 2, Math.min(w, box.w - 24));
    y = lowest ? lowest + 12 : box.y + (c.kind === 'group' ? 36 : 72);
  }
  const id = newId(new Set(layout.nodes.map((n) => n.id)), kind);
  const node: StoredNode =
    kind === 'group'
      ? { id, kind, layer: 'org', tone: GROUP_TONES[c?.tone ?? ''] ?? 'min', st: [x, y, w, h, 1, 'Nieuwe groep'] }
      : { id, kind, layer: 'top', lines: ['Nieuwe kaart'], st: [x, y, w, h, 1, ''] };
  const nodes = [...layout.nodes, node];
  return { layout: { ...layout, nodes: c ? growAround(nodes, c.id, y + h + 12, id) : nodes }, id };
}

/** The plate with another layout, taller when the drawing now ends lower. */
export function withLayout(plaat: StoredPlaat, layout: StoredLayout): StoredPlaat {
  const bottom = bottomOf(layout);
  const grown = bottom > bottomOf(plaat.layout) ? Math.max(plaat.viewbox_hoogte, bottom + 40) : plaat.viewbox_hoogte;
  return { ...plaat, layout, viewbox_hoogte: grown };
}

/**
 * The role of someone, which also decides how large the name is: with a role
 * large, without one small. So everybody in a team looks alike.
 */
export function setRole(n: StoredNode, role: string): StoredNode {
  if (n.kind !== 'mini') return setSt(n, 6, role);
  if (!role) return n;
  const st = [n.st[0], n.st[1], Math.max(n.st[2], 152), 48, n.st[4], '', role] as OrgPlaatState;
  return { ...n, kind: 'chip', st };
}

/**
 * A new person in a container, as large as the last one in it: below it, or for
 * a small one beside it when that fits. The container (and every container
 * around it) grows when there is no room.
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
  const people = layout.nodes.filter((n) => ids.has(n.id) && PERSON_KINDS.has(n.kind));
  const last = people.reduce<StoredNode | null>((a, n) => {
    if (!a) return n;
    const lower = n.st[1] + n.st[3] - (a.st[1] + a.st[3]);
    return lower > 0 || (lower === 0 && n.st[0] > a.st[0]) ? n : a;
  }, null);
  const small = !last || last.kind === 'mini' || !last.st[6];
  const w = last ? last.st[2] : Math.min(100, box.w - 24);
  const h = last ? last.st[3] : 22;
  const gap = h < 36 ? 6 : 8;
  const beside = !!last && small && last.st[0] + last.st[2] + gap + w <= box.x + box.w - 6;
  const left = people.filter((n) => n.kind === 'mini' || !n.st[6]).reduce((m, n) => Math.min(m, n.st[0]), Infinity);
  const x = !last ? box.x + 12 : beside ? last.st[0] + last.st[2] + gap : small ? left : last.st[0];
  const y = !last ? box.y + 36 : beside ? last.st[1] : last.st[1] + last.st[3] + gap;
  const id = newId(new Set(layout.nodes.map((n) => n.id)));
  const node: StoredNode = {
    id,
    kind: small ? 'mini' : 'chip',
    layer: 'top',
    st: small ? [x, y, w, h, 1] : [x, y, w, h, 1, '', ''],
    label: person ? person.naam.split(' ')[0] : 'Nieuw',
    emp: last?.emp ?? 'ext',
    ...(person ? { ref: `person:${person.id}` } : {}),
  };
  // grow the containers around the new name until it fits
  const nodes = growAround([...layout.nodes, node], containerId, y + h + 12, id);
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
