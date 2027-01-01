/**
 * Plates as data: who sits where, derived from the drawing itself. Everything
 * here is pure, so the list, the search and the Aantallen summary can be
 * tested without a DOM.
 */
import type { OrgPlaat, OrgPlaatEdge, OrgPlaatNode, OrgPlaatState } from '@/types/orgplaat';
import type { Box } from './pathTemplate';

export type Namen = 'alle' | 'abd' | 'aantallen';
export type Weergave = 'plaat' | 'lijst';
export type SortKey = 'plek' | 'naam' | 'rol' | 'werkgever';

export const NAMEN: Namen[] = ['alle', 'abd', 'aantallen'];
export const WEERGAVEN: Weergave[] = ['plaat', 'lijst'];
export const SORT_KEYS: SortKey[] = ['plek', 'naam', 'rol', 'werkgever'];

/** Employer codes and their labels; the code is also the dot's class suffix. */
export const EMP: Record<string, string> = {
  bzk: 'BZK',
  ezk: 'EZK',
  odi: 'ODI',
  ext: 'anders',
  logius: 'Logius',
  geo: 'Geonovum',
  kvk: 'KVK',
  min: 'ministerie',
};
/** The employers offered in the filter, in this order. */
export const EMP_FILTER = ['bzk', 'ezk', 'odi', 'logius', 'geo', 'kvk', 'ext'];

export interface PlateEdge extends OrgPlaatEdge {
  /** Identity across plates for transitions: from|to|kind|path. */
  key: string;
}

/** A plate prepared for drawing: lookups by node id and by edge key. */
export interface Plate {
  meta: OrgPlaat;
  nodes: OrgPlaatNode[];
  edges: PlateEdge[];
  map: Record<string, OrgPlaatNode>;
  emap: Record<string, PlateEdge>;
}

export const edgeKey = (e: OrgPlaatEdge) => [e.from, e.to, e.kind, e.path ?? ''].join('|');

/** "extern" and "ext" are the same employer; the drawing uses the short code. */
function normalizeEmp(emp: string | undefined): string | undefined {
  return emp === 'extern' ? 'ext' : emp;
}

export function toPlate(meta: OrgPlaat): Plate {
  const nodes = meta.nodes.map((n) => (n.emp ? { ...n, emp: normalizeEmp(n.emp) } : n));
  const edges = meta.edges.map((e) => ({ ...e, key: edgeKey(e) }));
  return {
    meta,
    nodes,
    edges,
    map: Object.fromEntries(nodes.map((n) => [n.id, n])),
    emap: Object.fromEntries(edges.map((e) => [e.key, e])),
  };
}

export interface FullBox extends Box {
  o: number;
}
export const box = (s: OrgPlaatState): FullBox => ({ x: s[0], y: s[1], w: s[2], h: s[3], o: s[4] });
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** The sub text, label or name override at st[5]. */
export const st5 = (s: OrgPlaatState) => str(s[5]);
/** The role at st[6]. */
export const st6 = (s: OrgPlaatState) => str(s[6]);

const isDated = (p: OrgPlaat) => p.soort === 'gedateerd';

/** Index of the newest dated plate (the one "nu" points at), or the last plate. */
export function newestIndex(platen: OrgPlaat[]): number {
  for (let i = platen.length - 1; i >= 0; i--) if (isDated(platen[i])) return i;
  return platen.length - 1;
}

/** Plate index for a route slug; also the aliases toen, nu and straks. Absent = nu. */
export function indexForSlug(platen: OrgPlaat[], slug: string | undefined): number {
  if (!platen.length) return -1;
  if (slug) {
    const i = platen.findIndex((p) => p.slug === slug);
    if (i >= 0) return i;
    if (slug === 'toen') return 0;
    if (slug === 'straks') {
      const s = platen.findIndex((p) => !isDated(p));
      if (s >= 0) return s;
    }
  }
  return newestIndex(platen);
}

const BOXKINDS = new Set(['org', 'brand', 'group', 'card']);
const area = (b: Box) => b.w * b.h;
const inBox = (a: Box, b: Box) =>
  a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;

export function boxLabel(e: OrgPlaatNode): string {
  if (e.kind === 'card')
    return (e.lines ?? []).reduce((s, l) => s + (s && !s.endsWith('.') ? ' ' : '') + l, '');
  if (e.kind === 'group') return st5(e.st);
  return e.label ?? '';
}

export interface Person {
  id: string;
  name: string;
  role: string;
  emp: string;
  abd: boolean;
  /** Labels of the boxes around this person, outer first. */
  place: string[];
  /** Ids of those boxes. */
  within: Set<string>;
  /** The innermost box. */
  inner: OrgPlaatNode | undefined;
  box: FullBox;
  /** The Bouwmeester person behind it, when linked. */
  personId?: string | null;
}

/** Every visible person on a plate, with the boxes around them (outer first). */
export function people(plate: Plate): Person[] {
  const boxes = plate.nodes.filter((e) => BOXKINDS.has(e.kind) && e.st[4] > 0.3);
  return plate.nodes
    .filter((e) => (e.kind === 'chip' || e.kind === 'mini') && e.st[4] > 0.5)
    .map((e) => {
      const b = box(e.st);
      const around = boxes
        .filter((o) => inBox(b, box(o.st)))
        .sort((p, q) => area(box(q.st)) - area(box(p.st)));
      const raw = st5(e.st) || e.label || '';
      const name = e.kind === 'chip' ? (raw === '-' ? '' : raw) : (e.label ?? '');
      // a role over several lines reads as one: "Product owner" + "Team X" -> "Product owner, Team X"
      const role = st6(e.st)
        .split('\n')
        .reduce((s, l) => (s ? s + (s.split(' ').length === 1 ? ' ' : ', ') + l : l), '');
      return {
        id: e.id,
        name,
        role,
        emp: e.emp ?? 'ext',
        abd: !!e.abd,
        place: around.map(boxLabel),
        within: new Set(around.map((o) => o.id)),
        inner: around[around.length - 1],
        box: b,
        personId: e.person_id,
      };
    });
}

export interface PlaceOption {
  id: string;
  label: string;
  depth: number;
}

/** The boxes of a plate that hold people, as a tree: outer boxes first, children by position. */
export function placeOptions(plate: Plate): PlaceOption[] {
  const ps = people(plate);
  const boxes = plate.nodes.filter(
    (e) => BOXKINDS.has(e.kind) && e.st[4] > 0.3 && ps.some((p) => p.within.has(e.id)),
  );
  const parent = new Map(
    boxes.map((b) => {
      const B = box(b.st);
      const outer = boxes
        .filter((o) => o !== b && inBox(B, box(o.st)) && area(box(o.st)) > area(B))
        .sort((p, q) => area(box(p.st)) - area(box(q.st)))[0];
      return [b.id, outer?.id] as const;
    }),
  );
  const out: PlaceOption[] = [];
  const walk = (id: string | undefined, depth: number) =>
    boxes
      .filter((b) => parent.get(b.id) === id)
      .sort((p, q) => p.st[1] - q.st[1] || p.st[0] - q.st[0])
      .forEach((b) => {
        out.push({ id: b.id, label: boxLabel(b), depth });
        walk(b.id, depth + 1);
      });
  walk(undefined, 0);
  return out;
}

export interface ListRow {
  naam: string;
  rol: string;
  werkgever: string;
  /** Its code, for the color. */
  emp: string;
  /** Place below the chosen box (or the full place without one), joined with " › ". */
  plek: string;
  /** The full path, for sorting and the CSV. */
  pad: string[];
  /** The name is hidden; the row shows the role in its place. */
  muted?: boolean;
  /** Opens the card of this person; only on a row that shows the name. */
  personId?: string | null;
}

export interface ListFilter {
  names: Namen;
  plek: string;
  werkgever: string;
  query: string;
  sort: SortKey;
}

export interface ListResult {
  rows: ListRow[];
  /** People in the selection (not rows: with Aantallen a row counts several). */
  total: number;
  /** People per employer code, most first. */
  counts: [string, number][];
}

const empLabel = (code: string) => EMP[code] ?? code;
const shown = (p: Person, names: Namen) => p.abd || names === 'alle';
const visibleText = (p: Person, names: Namen) =>
  [shown(p, names) ? p.name : '', p.role, p.place.join(' ')].join(' ').toLowerCase();

/**
 * The list as shown: filtered on place, employer and a search over what is
 * visible (a hidden name never matches, so a search cannot reveal that
 * someone is on the plate), then sorted.
 */
export function listRows(plate: Plate, f: ListFilter): ListResult {
  const base = f.plek && plate.map[f.plek] ? boxLabel(plate.map[f.plek]) : '';
  const where = (p: Person) => {
    const i = base ? p.place.indexOf(base) : -1;
    return (i >= 0 ? p.place.slice(i + 1) : p.place).join(' › ') || base;
  };
  const needle = f.query.trim().toLowerCase();
  const ps = people(plate).filter(
    (p) =>
      (!f.plek || p.within.has(f.plek)) &&
      (!f.werkgever || p.emp === f.werkgever) &&
      (!needle || visibleText(p, f.names).includes(needle)),
  );

  let rows: ListRow[] = [];
  if (f.names === 'aantallen') {
    const groups = new Map<string, { p: Person; n: number }>();
    for (const p of ps) {
      if (p.abd) {
        rows.push({ naam: p.name, rol: p.role, werkgever: empLabel(p.emp), emp: p.emp, plek: where(p), pad: p.place, personId: p.personId });
        continue;
      }
      const k = where(p) + '|' + p.emp;
      const g = groups.get(k) ?? { p, n: 0 };
      g.n++;
      groups.set(k, g);
    }
    groups.forEach(({ p, n }) =>
      rows.push({
        naam: n === 1 ? '1 persoon' : `${n} mensen`,
        rol: '',
        werkgever: empLabel(p.emp),
        emp: p.emp,
        plek: where(p),
        pad: p.place,
      }),
    );
  } else {
    rows = ps.map((p) => ({
      ...(shown(p, f.names) && p.name
        ? { naam: p.name, rol: p.role, personId: p.personId }
        : { naam: p.role || 'teamlid', rol: '', muted: true }),
      werkgever: empLabel(p.emp),
      emp: p.emp,
      plek: where(p),
      pad: p.place,
    }));
  }

  // empty values last; a box comes before its sub-boxes, so places sort on the full path
  const val = (r: ListRow, k: SortKey | 'pad') => (k === 'pad' || k === 'plek' ? r.pad.join('›') : r[k]);
  const cmp = (a: ListRow, b: ListRow, k: SortKey | 'pad') =>
    (val(a, k) || '￿').localeCompare(val(b, k) || '￿', 'nl');
  rows.sort((a, b) => cmp(a, b, f.sort) || cmp(a, b, 'pad') || cmp(a, b, 'naam'));

  const counts: Record<string, number> = {};
  ps.forEach((p) => {
    counts[p.emp] = (counts[p.emp] ?? 0) + 1;
  });
  return { rows, total: ps.length, counts: Object.entries(counts).sort((a, b) => b[1] - a[1]) };
}

/** The list as a CSV for Excel: semicolons and a BOM, so a Dutch Excel keeps the accents. */
export function listCsv(rows: ListRow[]): string {
  // A leading =, +, - or @ makes Excel run the cell as a formula.
  const tekst = (v: string) => (/^[=+\-@\t\r]/.test(v) ? "'" + v : v);
  const q = (v: string) => (/[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
  const lines = [
    ['Naam', 'Rol', 'Werkgever', 'Plek'],
    ...rows.map((x) => [x.naam, x.rol, x.werkgever, x.pad.join(' › ')]),
  ];
  return '﻿' + lines.map((l) => l.map((v) => q(tekst(v || ''))).join(';')).join('\r\n') + '\r\n';
}

/**
 * Search in the plate: people on what is visible of them (with ABD or
 * Aantallen a hidden name never matches), cards and boxes on their name.
 * Groups are left out, like in the list.
 */
export function searchHits(plate: Plate, names: Namen, query: string): string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const hits: string[] = [];
  for (const e of plate.nodes) {
    if (e.st[4] < 0.5) continue;
    let text: string;
    if (e.kind === 'chip' || e.kind === 'mini') {
      if (names === 'aantallen' && !e.abd) continue;
      const name = e.kind === 'chip' ? st5(e.st) || e.label || '' : (e.label ?? '');
      text = [(names === 'alle' || e.abd) && name !== '-' ? name : '', st6(e.st)].join(' ');
    } else if (e.kind === 'card') text = (e.lines ?? []).join(' ');
    else if (e.kind === 'org' || e.kind === 'brand') text = (e.label ?? '') + ' ' + st5(e.st);
    else continue;
    if (text.toLowerCase().includes(needle)) hits.push(e.id);
  }
  return hits;
}

export interface SummaryGroup {
  box: FullBox;
  /** Where the first person of the box sits: the pills start there. */
  first: FullBox;
  /** People per employer code, most first. */
  counts: [string, number][];
}

/** Aantallen on the plate: per innermost box, the people without a surname per employer. */
export function summaryGroups(plate: Plate): SummaryGroup[] {
  const groups = new Map<string, { box: FullBox; first: FullBox; counts: Record<string, number> }>();
  for (const p of people(plate)) {
    if (p.abd || !p.inner) continue;
    const g = groups.get(p.inner.id) ?? { box: box(p.inner.st), first: p.box, counts: {} };
    if (p.box.y < g.first.y - 1 || (Math.abs(p.box.y - g.first.y) <= 1 && p.box.x < g.first.x))
      g.first = p.box;
    g.counts[p.emp] = (g.counts[p.emp] ?? 0) + 1;
    groups.set(p.inner.id, g);
  }
  return [...groups.values()].map((g) => ({
    box: g.box,
    first: g.first,
    counts: Object.entries(g.counts).sort((a, b) => b[1] - a[1]),
  }));
}

export const empName = empLabel;
