/**
 * Read a plate back from its SVG.
 *
 * The download of a plate (ours, and the one of nldd-org before it) is the
 * drawing itself: every box, name and line is an element with its own numbers.
 * So the plate can be rebuilt from it, and compared and edited like any other.
 * What the drawing does not say is who a name is and which plate it was, so
 * ids come from the plates that are already there, or else from the text.
 *
 * Only numbers and text are taken over; no markup from the file ends up
 * anywhere. An SVG drawn in another program is refused.
 */
import type { OrgPlaat, OrgPlaatEdge, OrgPlaatEdgeKind, OrgPlaatNode, OrgPlaatState } from '@/types/orgplaat';
import type { StoredNode } from './editModel';
import { boxLabel } from './model';
import { defaultPath } from './render';

export interface SvgPlaat {
  titel: string;
  /** From the file name or the title; null when neither has a date. */
  peildatum: string | null;
  viewbox_hoogte: number;
  nodes: StoredNode[];
  edges: OrgPlaatEdge[];
  /** Lines whose two ends are not at a box; they are left out. */
  lijnenOvergeslagen: number;
}

export class SvgImportFout extends Error {}

/** The colours of the roles as the download writes them (light theme). */
const KLEUREN: Record<string, [number, number, number]> = {
  bzk: [34, 79, 129],
  ezk: [0, 100, 78],
  odi: [95, 75, 26],
  geo: [91, 47, 123],
  logius: [140, 55, 112],
  kvk: [183, 44, 32],
  ext: [85, 98, 115],
};
const NLDD_VLAK: [number, number, number] = [185, 231, 215];
const EZK_VLAK: [number, number, number] = [218, 243, 234];
const GELD: [number, number, number] = [140, 67, 0];
const GELD2: [number, number, number] = [190, 11, 88];

type Rgb = [number, number, number];
const afstand = (a: Rgb, b: Rgb) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0);

function stijl(e: Element, prop: string): string {
  for (const deel of (e.getAttribute('style') ?? '').split(';')) {
    const i = deel.indexOf(':');
    if (i > 0 && deel.slice(0, i).trim() === prop) return deel.slice(i + 1).trim();
  }
  return e.getAttribute(prop) ?? '';
}
function rgb(e: Element, prop: string): Rgb {
  const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(stijl(e, prop));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
}
/** The role whose colour is nearest: a new palette may shift a shade. */
function rol(kleur: Rgb, codes: string[]): string {
  return codes.reduce((a, b) => (afstand(KLEUREN[b], kleur) < afstand(KLEUREN[a], kleur) ? b : a));
}

const num = (e: Element, naam: string): number => {
  const v = Number(e.getAttribute(naam));
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
};
const kinderen = (e: Element, tag: string) => Array.from(e.children).filter((c) => c.localName === tag);
const tekst = (e: Element | undefined) => (e?.textContent ?? '').replace(/[\n\r\t]+/g, ' ').trim();
/** Lines as they were typed: one the drawing broke off because it was too wide goes back to the line before. */
const heleRegels = (delen: Element[]) =>
  delen.reduce<string[]>((uit, d) => {
    if (uit.length && d.hasAttribute('data-vervolg')) uit[uit.length - 1] += ` ${tekst(d)}`;
    else uit.push(tekst(d));
    return uit;
  }, []);
/** A text over several lines: one tspan per line. */
const regels = (e: Element | undefined) => (e ? heleRegels(kinderen(e, 'tspan')).join('\n').replace(/\n+$/, '') : '');

const KLEIN = new Set(['en', 'de', 'het', 'van', 'voor', 'in', 'op', 'te', 'tot', 'of', 'met', 'bij', 'aan', 'om']);
/**
 * The download writes the name of a group in capitals. "DIRECTIE DIGITALE
 * OVERHEID" becomes "Directie Digitale Overheid"; what looks like an
 * abbreviation stays. The drawing shows capitals either way.
 */
export function zonderKapitalen(naam: string): string {
  if (naam !== naam.toUpperCase()) return naam;
  return naam
    .split(' ')
    .map((w, i) => {
      const l = w.toLowerCase();
      if (i && KLEIN.has(l)) return l;
      if (w.replace(/[^\p{L}]/gu, '').length <= 3 || !/[AEIOUY]/.test(w) || /\d/.test(w)) return w;
      return w[0] + l.slice(1);
    })
    .join(' ');
}

const slugVan = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

/** "… 1 oktober 2026" or "…-2026-10-01.svg"; a month alone is its first day. */
export function datumUit(bestand: string, titel: string): string | null {
  const iso = /(20\d{2})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?(?!\d)/.exec(bestand);
  const inTitel = new RegExp(`(?:(\\d{1,2}) )?(${MAANDEN.join('|')}) (20\\d{2})`, 'i').exec(titel);
  if (inTitel) {
    const maand = MAANDEN.indexOf(inTitel[2].toLowerCase()) + 1;
    return `${inTitel[3]}-${String(maand).padStart(2, '0')}-${(inTitel[1] ?? '1').padStart(2, '0')}`;
  }
  return iso ? `${iso[1]}-${iso[2]}-${iso[3] ?? '01'}` : null;
}

function leesNode(g: Element, boven: boolean): StoredNode | null {
  const rect = kinderen(g, 'rect')[0];
  if (!rect) return null;
  const stip = kinderen(g, 'circle')[0];
  const teksten = kinderen(g, 'text');
  // The second text of a box or a person always has tspans, even when empty.
  const onder = teksten.find((t) => kinderen(t, 'tspan').length > 0);
  const los = heleRegels(teksten.filter((t) => t !== onder));
  const o = g.getAttribute('opacity');
  const st: OrgPlaatState = [num(rect, 'x'), num(rect, 'y'), num(rect, 'width'), num(rect, 'height'), o === null ? 1 : Number(o) || 0];
  const lijn = rgb(rect, 'stroke');
  const streep = rect.getAttribute('stroke-dasharray') ?? 'none';
  const gestreept = streep !== 'none' && streep !== '';
  const rx = num(rect, 'rx');

  if (!boven) {
    if (rx === 8) {
      st.push(zonderKapitalen(los[0] ?? ''));
      return {
        id: '',
        kind: 'group',
        layer: 'org',
        tone: rol(lijn, ['bzk', 'ezk', 'ext']).replace('ext', 'min'),
        st,
        ...(gestreept ? { dash: true } : {}),
      };
    }
    st.push(regels(onder));
    if (gestreept) st.push({ dash: true });
    let tone = rol(lijn, ['bzk', 'ezk', 'odi', 'geo', 'logius', 'ext']).replace('ext', 'min');
    if (rx === 6 && tone === 'odi') tone = 'brand';
    const vlak = rgb(rect, 'fill');
    if (tone === 'ezk' && afstand(vlak, NLDD_VLAK) < afstand(vlak, EZK_VLAK)) tone = 'nldd';
    return { id: '', kind: rx === 6 ? 'brand' : 'org', layer: 'org', tone, label: los[0] ?? '', st };
  }

  if (stip) {
    const emp = rol(rgb(stip, 'fill'), ['bzk', 'ezk', 'odi', 'logius', 'geo', 'kvk', 'ext']);
    const naam = los[0] ?? '';
    // Only people of the ABD stand on a plate with their surname.
    const abd = /\S+ .*\p{L}{2,}$/u.test(naam);
    if (num(stip, 'r') < 4.5) return { id: '', kind: 'mini', layer: 'top', label: naam, emp, st, ...(abd ? { abd } : {}) };
    st.push('', regels(onder));
    return { id: '', kind: 'chip', layer: 'top', label: naam || '-', emp, st, ...(abd ? { abd } : {}) };
  }
  if (rx === 6) {
    const sub = regels(onder);
    if (sub) st.push(sub);
    return { id: '', kind: 'card', layer: 'top', lines: los.slice(0, 6), st, ...(gestreept ? { dashed: true } : {}) };
  }
  const tweede = afstand(lijn, GELD2) < afstand(lijn, GELD);
  return { id: '', kind: 'money', layer: 'top', label: los[0] ?? '', st, ...(tweede ? { extra: 'm2' } : {}) };
}

const naamVan = (n: OrgPlaatNode | StoredNode) => boxLabel(n as OrgPlaatNode);
// A name without a role is drawn small, whichever of the two kinds it is stored as.
const sleutel = (n: OrgPlaatNode | StoredNode) =>
  `${n.kind === 'chip' && !n.st[6] ? 'mini' : n.kind}|${slugVan(naamVan(n))}`;

/**
 * Ids: the same name of the same kind is the same thing on every plate, which
 * keeps its links and lets it move from one plate to the next. A name that
 * occurs more than once takes the box around it along.
 */
function geefIds(nodes: StoredNode[], bekend: OrgPlaat[]): void {
  const bestaand = new Map<string, Set<string>>();
  for (const p of bekend)
    for (const n of p.nodes) {
      const s = sleutel(n);
      bestaand.set(s, (bestaand.get(s) ?? new Set()).add(n.id));
    }
  const aantal = new Map<string, number>();
  for (const n of nodes) aantal.set(sleutel(n), (aantal.get(sleutel(n)) ?? 0) + 1);

  const gebruikt = new Set<string>();
  const geef = (n: StoredNode, wens: string) => {
    let id = wens;
    for (let i = 2; gebruikt.has(id); i++) id = `${wens}-${i}`;
    gebruikt.add(id);
    n.id = id;
  };
  const VAK = new Set(['org', 'brand', 'group', 'card']);
  for (const n of nodes) {
    const s = sleutel(n);
    const eerder = bestaand.get(s);
    const kaal = slugVan(naamVan(n));
    if (kaal && aantal.get(s) === 1 && eerder?.size === 1) geef(n, [...eerder][0]);
    else if (kaal && aantal.get(s) === 1) geef(n, `${n.kind}-${kaal}`);
    else {
      const rond = nodes
        .filter((v) => v !== n && VAK.has(v.kind) && binnen(n.st, v.st))
        .sort((a, b) => a.st[2] * a.st[3] - b.st[2] * b.st[3])[0];
      const plek = rond ? slugVan(naamVan(rond)) : '';
      geef(n, [n.kind, kaal, plek].filter(Boolean).join('-').slice(0, 180));
    }
  }
}

const binnen = (a: OrgPlaatState, b: OrgPlaatState) =>
  a[0] >= b[0] - 1 && a[1] >= b[1] - 1 && a[0] + a[2] <= b[0] + b[2] + 1 && a[1] + a[3] <= b[1] + b[3] + 1;

/** Is the point on the edge of the box? A line stops 2 before it. */
function opRand(st: OrgPlaatState, x: number, y: number): boolean {
  const m = 2.6;
  const [bx, by, bw, bh] = st;
  if (x < bx - m || x > bx + bw + m || y < by - m || y > by + bh + m) return false;
  return !(x > bx + m && x < bx + bw - m && y > by + m && y < by + bh - m);
}

const kader = (n: StoredNode) => ({ x: n.st[0], y: n.st[1], w: n.st[2], h: n.st[3] });
const getallen = (d: string) => (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
const zelfdePad = (a: string, b: string) => {
  const p = getallen(a);
  const q = getallen(b);
  return p.length === q.length && p.every((v, i) => Math.abs(v - q[i]) < 0.6);
};

/** Where a path of M, H, V, L and C commands ends; null for anything else. */
function uiteinden(d: string): [number, number, number, number] | null {
  let x = 0;
  let y = 0;
  let begin: [number, number] | null = null;
  for (const [, cmd, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const v = getallen(rest);
    if (cmd === 'H' && v.length) x = v[v.length - 1];
    else if (cmd === 'V' && v.length) y = v[v.length - 1];
    else if ('MLC'.includes(cmd) && v.length >= 2) [x, y] = v.slice(-2);
    else return null;
    begin ??= [x, y];
  }
  return begin ? [...begin, x, y] : null;
}

function leesLijnen(laag: Element, nodes: StoredNode[]): { edges: OrgPlaatEdge[]; overgeslagen: number } {
  const edges: OrgPlaatEdge[] = [];
  let overgeslagen = 0;
  const alle = Array.from(laag.children);
  const grootte = (n: StoredNode) => n.st[2] * n.st[3];
  alle.forEach((p, i) => {
    if (p.localName !== 'path') return;
    const d = p.getAttribute('d') ?? '';
    const kind = /a-(opdracht|geld2|geld|sturing)\b/.exec(p.getAttribute('marker-end') ?? '')?.[1] as OrgPlaatEdgeKind | undefined;
    const eind = uiteinden(d);
    const raakt = (x: number, y: number) =>
      nodes.filter((n) => n.kind !== 'mini' && opRand(n.st, x, y)).sort((a, b) => grootte(a) - grootte(b));
    const van = eind ? raakt(eind[0], eind[1]) : [];
    const naar = eind ? raakt(eind[2], eind[3]) : [];
    if (!kind || !van.length || !naar.length) {
      overgeslagen++;
      return;
    }
    // Several boxes can share that edge. The pair that gives exactly this line
    // by default is the right one, and then it needs no path of its own.
    let paar: [StoredNode, StoredNode] | null = null;
    for (const a of van) for (const b of naar) if (!paar && a !== b && zelfdePad(defaultPath(kader(a), kader(b)).d, d)) paar = [a, b];
    const eigen = !paar;
    const b = paar?.[1] ?? naar[0];
    const a = paar?.[0] ?? van.find((n) => n !== b);
    if (!a) {
      overgeslagen++;
      return;
    }
    const volgende = alle[i + 1];
    const label = volgende?.localName === 'text' ? tekst(volgende) : '';
    edges.push({ from: a.id, to: b.id, kind, ...(label ? { label } : {}), ...(eigen ? { path: d } : {}) });
  });
  return { edges, overgeslagen };
}

/** A plate from the text of its SVG file. Throws `SvgImportFout` with what is wrong. */
export function leesSvgPlaat(bron: string, bestand: string, bekend: OrgPlaat[] = []): SvgPlaat {
  const doc = new DOMParser().parseFromString(bron, 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.localName !== 'svg' || doc.querySelector('parsererror')) throw new SvgImportFout('Dit bestand is geen geldige SVG.');
  const plaat = kinderen(svg, 'g').find((g) => kinderen(g, 'g').length >= 3);
  if (!plaat)
    throw new SvgImportFout('Dit is geen download van een orgplaat. Een tekening uit een ander programma kan Bouwmeester niet lezen.');
  const [org, lijnen, top, som] = kinderen(plaat, 'g');
  if (som && som.children.length > 0)
    throw new SvgImportFout('Op deze plaat staan aantallen in plaats van namen. Download hem opnieuw met alle namen.');

  const nodes = [
    ...kinderen(org, 'g').map((g) => leesNode(g, false)),
    ...kinderen(top, 'g').map((g) => leesNode(g, true)),
  ].filter((n): n is StoredNode => n !== null && n.st[4] > 0);
  if (!nodes.length) throw new SvgImportFout('Op deze plaat staan geen vakken.');
  geefIds(nodes, bekend);
  const { edges, overgeslagen } = leesLijnen(lijnen, nodes);

  const schuif = Number(/translate\(\s*[\d.-]+[ ,]+([\d.-]+)/.exec(plaat.getAttribute('transform') ?? '')?.[1] ?? 0);
  const hoogte = Number((svg.getAttribute('viewBox') ?? '').split(/[ ,]+/)[3]) - schuif;
  const laagste = nodes.reduce((m, n) => Math.max(m, n.st[1] + n.st[3]), 0);
  const titel = tekst(kinderen(svg, 'text')[0])
    .replace(/^Orgplaat · /, '')
    .replace(/(^| · )Nu · /, '$1')
    .replace(/ · (alleen ABD-namen|aantallen)$/, '');
  return {
    titel,
    peildatum: datumUit(bestand, titel),
    viewbox_hoogte: Math.round(Number.isFinite(hoogte) && hoogte >= 100 ? hoogte : laagste + 40),
    nodes,
    edges,
    lijnenOvergeslagen: overgeslagen,
  };
}

const KORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

/** The plates as the import takes them. An older one is frozen at once. */
export function importVan(platen: { plaat: SvgPlaat; peildatum: string }[], bekend: OrgPlaat[]) {
  const data = [...platen.map((p) => p.peildatum), ...bekend.map((p) => (p.soort === 'gedateerd' ? p.peildatum : null))];
  const nieuwste = data.filter((d): d is string => !!d).sort().pop();
  return {
    platen: platen.map(({ plaat, peildatum }) => {
      // The same date is the same plate: keep its address and its caption.
      const bestaand = bekend.find((p) => p.soort === 'gedateerd' && p.peildatum === peildatum);
      const [j, m, d] = peildatum.split('-').map(Number);
      return {
        slug: bestaand?.slug ?? peildatum,
        soort: 'gedateerd' as const,
        peildatum,
        nav: bestaand?.nav ?? `${d} ${KORT[m - 1]} ${j}`,
        titel: plaat.titel || bestaand?.titel || `Orgplaat ${peildatum}`,
        bijschrift: bestaand?.bijschrift ?? '',
        bijschrift_abd: bestaand?.bijschrift_abd ?? null,
        viewbox_hoogte: plaat.viewbox_hoogte,
        layout: { nodes: plaat.nodes, edges: plaat.edges },
        bevroren: peildatum !== nieuwste,
      };
    }),
  };
}
