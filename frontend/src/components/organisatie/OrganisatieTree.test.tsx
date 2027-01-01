import { act, fireEvent } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { clickNldd, renderWithProviders } from '@/test/utils';
import type { OrganisatieEenheidTreeNode } from '@/types';
import { OrganisatieTree } from './OrganisatieTree';

beforeAll(() => {
  const g = globalThis as unknown as { CSS?: { supports?: unknown } };
  if (typeof g.CSS?.supports !== 'function') g.CSS = { ...(g.CSS ?? {}), supports: () => false };
});

function eenheid(id: string, extra: Partial<OrganisatieEenheidTreeNode> = {}): OrganisatieEenheidTreeNode {
  return { id, naam: id, type: 'directie', created_at: '', personen_count: 0, children: [], ...extra };
}

const tree = [eenheid('ouder', { children: [eenheid('kind', { geldig_tot: '2026-01-01' })] })];

function show(props: Partial<Parameters<typeof OrganisatieTree>[0]> = {}) {
  const onDropPerson = vi.fn();
  renderWithProviders(
    <OrganisatieTree tree={tree} selectedId={null} onSelect={vi.fn()} onDropPerson={onDropPerson} {...props} />,
  );
  return { onDropPerson };
}

const rows = () => [...document.querySelectorAll('nldd-list[type="tree"] nldd-list-item')];

function drag(type: string, target: Element, relatedTarget: Element | null = null) {
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
  Object.assign(event, { dataTransfer: { getData: () => 'persoon', dropEffect: '' }, relatedTarget });
  act(() => void target.dispatchEvent(event));
  return event;
}

describe('OrganisatieTree', () => {
  it('renders the children of a branch only once it is open, inside its own row', () => {
    show();
    expect(rows()).toHaveLength(1);
    clickNldd(rows()[0].querySelector('nldd-list-item-segment[disclosure]')!);
    expect(rows()).toHaveLength(2);
    expect(rows()[1].parentElement).toBe(rows()[0]);
    expect(rows()[1].getAttribute('slot')).toBe('children');
  });

  it('opens a closed branch with ArrowRight', () => {
    show();
    fireEvent.keyDown(rows()[0], { key: 'ArrowRight' });
    expect(rows()).toHaveLength(2);
  });

  it('drops a person on the row under the pointer, not on its parent', () => {
    const { onDropPerson } = show({ expandedByDefaultIds: new Set(['ouder']) });
    const [ouder, kind] = rows();
    drag('dragover', ouder.querySelector('nldd-text-cell')!);
    expect([ouder, kind].map((r) => r.hasAttribute('selected'))).toEqual([true, false]);
    drag('dragleave', ouder, kind);
    expect(drag('dragover', kind).defaultPrevented).toBe(true);
    expect([ouder, kind].map((r) => r.hasAttribute('selected'))).toEqual([false, true]);
    drag('drop', kind);
    expect(onDropPerson.mock.calls).toEqual([['persoon', 'kind']]);
    expect(kind.hasAttribute('selected')).toBe(false);
  });

  it('shows everyone in a branch once, not the sum of the units in it', () => {
    show({
      tree: [
        eenheid('dg', {
          personen_totaal: 2,
          children: [
            eenheid('een', { personen_count: 2, personen_totaal: 2 }),
            eenheid('twee', { personen_count: 1, personen_totaal: 1 }),
          ],
        }),
      ],
    });
    expect(rows()[0].querySelector('nldd-text-cell')!.getAttribute('supporting-text')).toContain('2 personen');
  });

  it('says apart how many people of an employer work in another eenheid', () => {
    const regel = () => rows()[0].querySelector('nldd-text-cell')!.getAttribute('supporting-text');
    show({ tree: [eenheid('odi', { personen_count: 10, personen_totaal: 10, personen_elders: 43 })] });
    expect(regel()).toContain('10 personen · nog 43 in dienst die elders werken');
  });

  it('opens every branch while searching and says when a unit was dissolved', () => {
    show({ searchTerm: 'kind' });
    expect(rows()).toHaveLength(2);
    expect(rows()[1].querySelector('nldd-text-cell')!.getAttribute('supporting-text'))
      .toContain('opgeheven per 2026-01-01');
  });
});
