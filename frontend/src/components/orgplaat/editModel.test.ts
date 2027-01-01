import { describe, expect, it } from 'vitest';
import {
  addBox,
  addEdge,
  addPerson,
  containerOf,
  contents,
  hitTest,
  moveNodes,
  removeNode,
  setRole,
  toDisplay,
  withLayout,
  type StoredLayout,
  type StoredPlaat,
} from './editModel';

const layout: StoredLayout = {
  nodes: [
    { id: 'org', kind: 'org', layer: 'org', st: [0, 0, 400, 400, 1, ''], label: 'Org' },
    { id: 'grp', kind: 'group', layer: 'org', st: [20, 40, 300, 200, 1, 'Groep'] },
    { id: 'a', kind: 'chip', layer: 'top', st: [32, 76, 152, 48, 1, '', 'rol'], label: 'Een', emp: 'bzk' },
    { id: 'b', kind: 'chip', layer: 'top', st: [32, 132, 152, 48, 1, '', ''], label: 'Twee', emp: 'odi', ref: 'person:p2' },
  ],
  edges: [{ from: 'org', to: 'a', kind: 'geld' }],
};

describe('editModel', () => {
  it('hits the top layer and the smallest box', () => {
    expect(hitTest(layout.nodes, 40, 80)).toBe('a');
    expect(hitTest(layout.nodes, 250, 60)).toBe('grp');
    expect(hitTest(layout.nodes, 380, 380)).toBe('org');
    expect(hitTest(layout.nodes, 900, 900)).toBeNull();
  });

  it('moves a container with what is inside it', () => {
    expect(contents(layout.nodes, 'grp').sort()).toEqual(['a', 'b']);
    expect(contents(layout.nodes, 'a')).toEqual([]);
    const moved = moveNodes(layout, ['grp', ...contents(layout.nodes, 'grp')], 8, 4);
    expect(moved.nodes.find((n) => n.id === 'b')!.st.slice(0, 2)).toEqual([40, 136]);
    expect(moved.nodes.find((n) => n.id === 'org')!.st[0]).toBe(0);
    expect(layout.nodes.find((n) => n.id === 'b')!.st[0]).toBe(32);
  });

  it('adds a person below the last one and grows the group', () => {
    const { layout: next, id } = addPerson(layout, 'grp', { id: 'p9', naam: 'Nieuwe Mens' });
    const chip = next.nodes.find((n) => n.id === id)!;
    expect(chip.st.slice(0, 4)).toEqual([32, 188, 152, 48]);
    expect(chip.ref).toBe('person:p9');
    expect(chip.label).toBe('Nieuwe');
    expect(chip.emp).toBe('odi');
    expect(containerOf(next.nodes, id)).toBe('grp');
    const grp = next.nodes.find((n) => n.id === 'grp')!;
    expect(grp.st[1] + grp.st[3]).toBeGreaterThanOrEqual(188 + 48);
  });

  it('adds someone as small as the others in the team, beside them while that fits', () => {
    const klein: StoredLayout = {
      nodes: [
        { id: 't', kind: 'card', layer: 'top', st: [0, 0, 240, 120, 1], lines: ['Team'] },
        { id: 'm', kind: 'mini', layer: 'top', st: [10, 40, 100, 22, 1], label: 'Een', emp: 'odi' },
      ],
      edges: [],
    };
    const een = addPerson(klein, 't');
    const twee = addPerson(een.layout, 't');
    const van = (l: StoredLayout, id: string) => l.nodes.find((n) => n.id === id)!;
    expect(van(een.layout, een.id)).toMatchObject({ kind: 'mini', st: [116, 40, 100, 22, 1] });
    expect(van(twee.layout, twee.id).st.slice(0, 2)).toEqual([10, 68]);
    expect(setRole(van(een.layout, een.id), 'rol')).toMatchObject({ kind: 'chip', st: [116, 40, 152, 48, 1, '', 'rol'] });
  });

  it('adds a group below what is in the box, and grows the box around it', () => {
    const { layout: next, id } = addBox(layout, 'group', 'grp');
    const nieuw = next.nodes.find((n) => n.id === id)!;
    expect(nieuw.st.slice(0, 4)).toEqual([32, 192, 276, 120]);
    expect(containerOf(next.nodes, id)).toBe('grp');
    expect(containerOf(next.nodes, 'grp')).toBe('org');
    expect(next.nodes.find((n) => n.id === 'a')).toBe(layout.nodes[2]);
    // without a box: under the whole drawing
    const onder = addBox(layout, 'card', null);
    expect(onder.layout.nodes.find((n) => n.id === onder.id)!.st[1]).toBe(420);
  });

  it('makes the plate taller only when the drawing ends lower', () => {
    const p = { viewbox_hoogte: 410, layout } as StoredPlaat;
    expect(withLayout(p, moveNodes(layout, ['org'], 0, 100)).viewbox_hoogte).toBe(540);
    expect(withLayout(p, moveNodes(layout, ['a'], 0, 100)).viewbox_hoogte).toBe(410);
  });

  it('removes a node with its lines, and adds a line once', () => {
    expect(removeNode(layout, 'a').edges).toEqual([]);
    const twice = addEdge(addEdge(layout, 'org', 'b', 'sturing'), 'org', 'b', 'sturing');
    expect(twice.edges).toHaveLength(2);
    expect(addEdge(layout, 'a', 'a', 'geld').edges).toHaveLength(1);
  });

  it('shows linked names from the resolved plate or the person picked', () => {
    const stored: StoredPlaat = {
      id: 'x', slug: 's', soort: 'gedateerd', peildatum: '2026-01-01', nav: 's', titel: 't',
      bijschrift: '', bijschrift_abd: null, viewbox_hoogte: 500, layout, kring_id: null, volgorde: 0, bevroren_at: null,
      layout_sha256: 'sha-1',
    };
    const people = new Map([['p2', 'Twee Achternaam'], ['p3', 'Drie Mens']]);
    const resolved = { ...toDisplay(stored, undefined, people), nodes: [{ ...layout.nodes[3], person_id: 'p2', label: 'Twee A.' }] };
    expect(toDisplay(stored, resolved, people).nodes[3].label).toBe('Twee A.');
    const relinked = { ...stored, layout: { ...layout, nodes: layout.nodes.map((n) => (n.id === 'b' ? { ...n, ref: 'person:p3' } : n)) } };
    const shown = toDisplay(relinked, resolved, people).nodes[3];
    expect(shown.label).toBe('Drie');
    expect(shown.person_id).toBe('p3');
  });
});
