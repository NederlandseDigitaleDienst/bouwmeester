import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { LijstRij, type LijstRijProps } from './LijstRij';
import { SmalContext } from './smal';

const rij = (props: Partial<LijstRijProps>, smal = false) =>
  render(
    <MemoryRouter>
      <SmalContext.Provider value={smal}>
        <LijstRij titel="Notitie lezen" {...props} />
      </SmalContext.Provider>
    </MemoryRouter>,
  ).container;

const bzk = { id: 'bzk', naam: 'BZK', kort: 'BZK', kleur: 'bzk' };
const inRegel = (el: HTMLElement) => [...el.querySelectorAll('[slot="supporting-text"] nldd-tag')].map((t) => t.getAttribute('text'));

describe('LijstRij', () => {
  it('has the status and the employer on the right where there is room', () => {
    const el = rij({ status: { tekst: 'Open' }, werkgever: bzk, feiten: ['Team X'] });
    expect(inRegel(el)).toEqual([]);
    expect(el.querySelectorAll('nldd-cell nldd-tag')).toHaveLength(2);
  });

  it('has them in the line in a narrow window, and takes no fixed width from the title', () => {
    const el = rij({ status: { tekst: 'Open' }, werkgever: bzk, datum: { tekst: '5 jan.' } }, true);
    expect(inRegel(el)).toEqual(['Open', 'BZK']);
    expect(el.querySelector('nldd-cell[width="128px"]')).toBeNull();
    expect(el.querySelector('nldd-text-cell[text="5 jan."]')?.getAttribute('width')).toBe('fit-content');
  });

  it('keeps the place of the menu free on a row without one', () => {
    const einde = (props: Partial<LijstRijProps>) =>
      rij({ datum: { tekst: '5 jan.' }, ...props }).querySelector('nldd-list-item-segment')!.lastElementChild!;
    expect(einde({ acties: [] }).getAttribute('size')).toBe('44');
    expect(einde({}).getAttribute('size')).toBe('28');
    expect(einde({ acties: [{ text: 'Openen', icon: 'person', onSelect: () => {} }] }).tagName).toBe('NLDD-TEXT-CELL');
  });
});
