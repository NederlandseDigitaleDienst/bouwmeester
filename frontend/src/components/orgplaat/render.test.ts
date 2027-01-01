import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgPlaatRenderer } from './render';
import { toPlate } from './model';
import { plaat, samplePlaat } from './fixtures';

function setup() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  document.body.append(svg);
  const r = new OrgPlaatRenderer(svg);
  const first = samplePlaat();
  // the second plate moves Persoon A, drops Persoon D and the custom edge, adds a new chip
  const second = plaat({
    slug: '2026-06-01',
    viewbox_hoogte: 1000,
    nodes: [
      ...first.nodes
        .filter((n) => n.id !== 'team-x-d')
        .map((n) => (n.id === 'p-a' ? { ...n, st: [500, 50, 200, 40, 1, '', 'Directeur'] as typeof n.st } : n)),
      { id: 'p-f', kind: 'chip', layer: 'top', label: 'Persoon F', emp: 'ezk', st: [60, 320, 200, 40, 1] },
    ],
    edges: [first.edges[0]],
  });
  r.setPlates([toPlate(first), toPlate(second)]);
  return { svg, r };
}

const group = (svg: SVGSVGElement, text: string) =>
  [...svg.querySelectorAll('g')].find((g) =>
    [...g.children].some((t) => t.tagName === 'text' && t.textContent === text),
  );

describe('OrgPlaatRenderer', () => {
  let frames: FrameRequestCallback[];
  let now: number;

  beforeEach(() => {
    frames = [];
    now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const runFrames = (until: number) => {
    while (frames.length) {
      now = Math.min(now + 100, until);
      frames.shift()!(now);
    }
  };

  it('knows whose name stands somewhere, but not while it is hidden', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    document.body.append(svg);
    const r = new OrgPlaatRenderer(svg);
    const first = samplePlaat();
    r.setPlates([toPlate({ ...first, nodes: first.nodes.map((n) => (n.id === 'p-b' ? { ...n, person_id: 'b' } : n)) })]);
    r.go(0, false);
    const name = group(svg, 'Persoon B')!;
    expect(r.personAt(name.firstElementChild!)).toBe('b');
    expect(r.personAt(group(svg, 'Persoon A')!)).toBeNull();
    r.setNames('abd');
    r.go(0, false);
    expect(r.personAt(name)).toBeNull();
  });

  it('draws everybody without a role equally small', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    document.body.append(svg);
    const r = new OrgPlaatRenderer(svg);
    const naam = { layer: 'top' as const, emp: 'odi' };
    r.setPlates([
      toPlate(
        plaat({
          slug: 'x',
          nodes: [
            { id: 'a', kind: 'mini', label: 'Een', st: [0, 0, 100, 22, 1], ...naam },
            { id: 'b', kind: 'chip', label: 'Twee', st: [0, 30, 100, 40, 1, '', ''], ...naam },
            { id: 'c', kind: 'chip', label: 'Drie', st: [0, 80, 100, 40, 1, '', 'Leidt'], ...naam },
          ],
        }),
      ),
    ]);
    r.go(0, false);
    const vorm = (text: string) => {
      const g = group(svg, text)!;
      return [g.getAttribute('class'), g.querySelector('rect')!.getAttribute('height'), g.querySelector('circle')!.getAttribute('r')];
    };
    expect(vorm('Twee')).toEqual(vorm('Een'));
    expect(vorm('Drie')).toEqual(['chip', '40', '5']);
  });

  it('draws a plate at once the first time', () => {
    const { svg, r } = setup();
    r.go(0);
    expect(svg.getAttribute('viewBox')).toBe('0 0 1200 800');
    expect(group(svg, 'Persoon A')).toBeTruthy();
    expect(svg.querySelectorAll('marker')).toHaveLength(4);
    // the custom path is evaluated against the boxes
    const custom = [...svg.querySelectorAll('path.edge')].find((p) => p.getAttribute('d')?.startsWith('M900,50'));
    expect(custom?.getAttribute('d')).toBe('M900,50 V398');
    expect(frames).toHaveLength(0);
  });

  it('animates to another plate without rebuilding the nodes', () => {
    const { svg, r } = setup();
    r.go(0);
    const a = group(svg, 'Persoon A')!;
    r.go(1);
    expect(frames.length).toBe(1);
    now = 550;
    frames.shift()!(now);
    // halfway: Persoon A is between 700 and 500, the viewBox between 800 and 1000
    const x = Number(a.querySelector('rect')!.getAttribute('x'));
    expect(x).toBeGreaterThan(500);
    expect(x).toBeLessThan(700);
    runFrames(1100);
    expect(group(svg, 'Persoon A')).toBe(a);
    expect(a.querySelector('rect')!.getAttribute('x')).toBe('500');
    expect(svg.getAttribute('viewBox')).toBe('0 0 1200 1000');
    // gone on the target plate: hidden, still in the DOM for the way back
    const d = group(svg, 'Persoon D')!;
    expect(d.style.display).toBe('none');
    expect(group(svg, 'Persoon F')!.style.display).toBe('');
  });

  it('hides names without a surname with ABD and counts them with Aantallen', () => {
    const { svg, r } = setup();
    r.go(0);
    r.setNames('abd');
    expect(group(svg, 'Persoon B')).toBeUndefined();
    expect(group(svg, 'Persoon A')).toBeTruthy();
    r.setNames('aantallen');
    const sums = [...svg.querySelectorAll('g.sum text')].map((t) => t.textContent);
    expect(sums).toEqual(['2 × ODI', '1 × extern']);
  });

  it('marks search hits and clears them', () => {
    const { svg, r } = setup();
    r.go(0);
    r.setHits(['p-a']);
    expect(svg.classList.contains('searching')).toBe(true);
    expect(group(svg, 'Persoon A')!.classList.contains('hit')).toBe(true);
    r.setHits(null);
    expect(svg.classList.contains('searching')).toBe(false);
    expect(group(svg, 'Persoon A')!.classList.contains('hit')).toBe(false);
  });

  it('draws a name that is wider than its box smaller, and leaves the others', () => {
    const proto = SVGElement.prototype as unknown as { getComputedTextLength?: () => number };
    proto.getComputedTextLength = function (this: SVGElement) {
      return (this.textContent ?? '').length * 8;
    };
    try {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      document.body.append(svg);
      const r = new OrgPlaatRenderer(svg);
      const mini = (id: string, label: string, y: number) =>
        ({ id, kind: 'mini' as const, layer: 'top' as const, label, emp: 'ezk', st: [0, y, 100, 22, 1] as [number, number, number, number, number] });
      r.setPlates([toPlate(plaat({ slug: 'nu', nodes: [mini('a', 'Maximiliaan Alexander', 0), mini('b', 'Bo', 30)], edges: [] }))]);
      r.go(0);
      const size = (naam: string) => parseFloat(group(svg, naam)!.querySelector('text')!.style.fontSize);
      expect(size('Maximiliaan Alexander')).toBeLessThan(13);
      expect(size('Bo')).toBeNaN();
    } finally {
      delete proto.getComputedTextLength;
    }
  });

  it('measures again when the plate only gets a size after it was drawn', () => {
    const proto = SVGElement.prototype as unknown as { getComputedTextLength?: () => number };
    let shown = false;
    proto.getComputedTextLength = function (this: SVGElement) {
      return shown ? (this.textContent ?? '').length * 8 : 0;
    };
    let resize: (width: number) => void = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: (entries: { contentRect: { width: number } }[]) => void) {
          resize = (width) => cb([{ contentRect: { width } }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      document.body.append(svg);
      const r = new OrgPlaatRenderer(svg);
      const nodes = [
        { id: 'a', kind: 'mini' as const, layer: 'top' as const, label: 'Maximiliaan Alexander', emp: 'ezk', st: [0, 0, 100, 22, 1] as [number, number, number, number, number] },
        { id: 'k', kind: 'card' as const, layer: 'org' as const, lines: ['Een heel lange titel'], st: [0, 40, 100, 90, 1] as [number, number, number, number, number] },
      ];
      r.setPlates([toPlate(plaat({ slug: 'nu', nodes, edges: [] }))]);
      r.go(0);
      const size = () => parseFloat(group(svg, 'Maximiliaan Alexander')!.querySelector('text')!.style.fontSize);
      const titleLines = () => [...svg.querySelectorAll('text.cl')].map((t) => t.textContent);
      resize(0);
      expect(size()).toBeNaN();
      expect(titleLines()).toContain('Een heel lange titel');
      shown = true;
      resize(1200);
      expect(size()).toBeLessThan(13);
      expect(titleLines()).not.toContain('Een heel lange titel');
    } finally {
      delete proto.getComputedTextLength;
      vi.unstubAllGlobals();
    }
  });
});
