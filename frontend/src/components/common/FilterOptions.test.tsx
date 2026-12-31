import { act, fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FilterGroup } from './FilterOptions';

const options = [
  { value: 'doel', label: 'Doel' },
  { value: 'dossier', label: 'Dossier' },
  { value: 'effect', label: 'Effect' },
];

function fire(el: Element, type: string) {
  act(() => {
    fireEvent(el, new CustomEvent(type));
  });
}

describe('FilterGroup', () => {
  it('toggles one option, and everything with the first row', () => {
    const onChange = vi.fn();
    const { container } = render(
      <FilterGroup title="Type" value={new Set(['doel'])} onChange={onChange} options={options} allLabel="Alle types" />,
    );
    const rows = container.querySelectorAll('nldd-list-item');
    fire(rows[2], 'change');
    expect(onChange).toHaveBeenLastCalledWith(new Set(['doel', 'dossier']));
    fire(rows[1], 'change');
    expect(onChange).toHaveBeenLastCalledWith(new Set());
    fire(rows[0], 'change');
    expect(onChange).toHaveBeenLastCalledWith(new Set(['doel', 'dossier', 'effect']));
  });
});

describe('FilterGroup with emptyIsAll', () => {
  function rows(value: Set<string>) {
    const onChange = vi.fn();
    const { container } = render(
      <FilterGroup title="Type" value={value} onChange={onChange} options={options} allLabel="Alle typen" emptyIsAll />,
    );
    return { onChange, items: container.querySelectorAll('nldd-list-item') };
  }

  it('checks "Alle" while nothing is chosen, and keeps it checked on a second tap', () => {
    const { onChange, items } = rows(new Set());
    expect([...items].map((i) => i.hasAttribute('checked'))).toEqual([true, false, false, false]);
    fire(items[0], 'change');
    expect(onChange).toHaveBeenCalledWith(new Set());
  });

  it('narrows to one option with one tap', () => {
    const { onChange, items } = rows(new Set());
    fire(items[1], 'change');
    expect(onChange).toHaveBeenCalledWith(new Set(['doel']));
  });

  it('turns the filter off when the last option is checked as well', () => {
    const { onChange, items } = rows(new Set(['doel', 'dossier']));
    fire(items[3], 'change');
    expect(onChange).toHaveBeenCalledWith(new Set());
  });
});
