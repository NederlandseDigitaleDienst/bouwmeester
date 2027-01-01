import { beforeAll, describe, expect, it, vi } from 'vitest';
import { plaat, samplePlaat } from './fixtures';
import { exportSvg } from './downloads';
import { toPlate } from './model';
import { OrgPlaatRenderer } from './render';
import { datumUit, importVan, leesSvgPlaat, zonderKapitalen } from './svgImport';

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
});

/** The drawing of a plate, as the download writes it. */
async function teken(p = samplePlaat()): Promise<string> {
  const scope = document.createElement('div');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  scope.append(svg);
  document.body.append(scope);
  const r = new OrgPlaatRenderer(svg);
  r.setPlates([toPlate(p)]);
  r.setNames('alle');
  r.go(0, false);
  const { text } = await exportSvg(svg, scope, 'Orgplaat · Nu · Plaat');
  r.destroy();
  scope.remove();
  // jsdom writes the namespace twice, a browser once.
  return text.replace(/(xmlns="[^"]+") xmlns="[^"]+"/, '$1');
}

describe('leesSvgPlaat', () => {
  it('reads boxes, names and lines back from the drawing', async () => {
    const bron = samplePlaat();
    const uit = leesSvgPlaat(await teken(bron), 'plaat-2026-01-01.svg', [bron]);
    const getekend = bron.nodes.filter((n) => n.st[4] > 0);
    expect(uit.nodes.map((n) => n.id).sort()).toEqual(getekend.map((n) => n.id).sort());
    for (const n of getekend) {
      const terug = uit.nodes.find((m) => m.id === n.id)!;
      expect(terug.kind).toBe(n.kind);
      expect(terug.st.slice(0, 5)).toEqual(n.st.slice(0, 5));
    }
    expect(uit.edges.map((e) => [e.from, e.to, e.kind])).toContainEqual(['org-a', 'team-x', 'opdracht']);
    expect(uit.titel).toBe('Plaat');
    expect(uit.peildatum).toBe('2026-01-01');
  });

  it('breaks off a text that is too wide, and reads it back whole', async () => {
    const lang = 'Een ondertekst die niet op één regel in het vak past';
    const bron = samplePlaat();
    bron.nodes = [
      { id: 'org-a', kind: 'org', layer: 'org', tone: 'bzk', label: 'Org A', st: [0, 0, 200, 300, 1, `Kort\n${lang}`] },
      { id: 'kaart', kind: 'card', layer: 'top', lines: ['Kaart met een lange titel'], st: [10, 120, 120, 120, 1, lang] },
    ];
    bron.edges = [];
    const svg = await teken(bron);
    expect(svg).toContain('data-vervolg');
    expect(svg).not.toContain(lang);
    const [org, kaart] = leesSvgPlaat(svg, 'plaat-2026-01-01.svg', [bron]).nodes;
    expect(org.st[5]).toBe(`Kort\n${lang}`);
    expect(kaart.lines).toEqual(['Kaart met een lange titel']);
    expect(kaart.st[5]).toBe(lang);
  });

  it('refuses a drawing of another program', () => {
    expect(() => leesSvgPlaat('<svg xmlns="http://www.w3.org/2000/svg"><g/></svg>', 'x.svg')).toThrow(/ander programma/);
    expect(() => leesSvgPlaat('geen svg', 'x.svg')).toThrow(/geen geldige SVG/);
  });
});

describe('importVan', () => {
  const svg = (titel: string) => ({ titel, peildatum: null, viewbox_hoogte: 500, nodes: [], edges: [], lijnenOvergeslagen: 0 });

  it('freezes all but the newest, and keeps the address of a plate that is there', () => {
    const er = plaat({ slug: 'start', peildatum: '2026-02-01', bijschrift: 'Tekst' });
    const uit = importVan(
      [
        { plaat: svg('Oud'), peildatum: '2026-02-01' },
        { plaat: svg('Nieuw'), peildatum: '2026-03-15' },
      ],
      [er],
    ).platen;
    expect(uit.map((p) => [p.slug, p.bevroren])).toEqual([
      ['start', true],
      ['2026-03-15', false],
    ]);
    expect(uit[0].bijschrift).toBe('Tekst');
    expect(uit[1].nav).toBe('15 mrt 2026');
  });
});

it('reads a date from the title or the file name', () => {
  expect(datumUit('x.svg', 'Plaat 1 oktober 2026')).toBe('2026-10-01');
  expect(datumUit('x-2026-03.svg', 'Plaat')).toBe('2026-03-01');
  expect(datumUit('x.svg', 'Plaat')).toBeNull();
});

it('takes the capitals off a group name, not off an abbreviation', () => {
  expect(zonderKapitalen('DIRECTIE APPEL EN PEER')).toBe('Directie Appel en Peer');
  expect(zonderKapitalen('DG ABC')).toBe('DG ABC');
});
