import { act, fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ActiveFilters, FilterGroup } from './FilterOptions';
import { MenuAction } from './MoreMenu';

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

describe('ActiveFilters', () => {
  it('shows nothing while the filter does not narrow the list', () => {
    const { container, rerender } = render(
      <ActiveFilters value={new Set(['doel', 'dossier', 'effect'])} onChange={vi.fn()} options={options} />,
    );
    expect(container.querySelectorAll('nldd-token')).toHaveLength(0);
    rerender(<ActiveFilters value={new Set()} onChange={vi.fn()} options={options} />);
    expect(container.querySelectorAll('nldd-token')).toHaveLength(0);
  });

  it('takes one value away', () => {
    const onChange = vi.fn();
    const { container } = render(
      <ActiveFilters value={new Set(['doel', 'effect'])} onChange={onChange} options={options} />,
    );
    fire(container.querySelectorAll('nldd-token')[0], 'dismiss');
    expect(onChange).toHaveBeenCalledWith(new Set(['effect']));
  });

  it('brings everything back with the last value, instead of an empty list', () => {
    const onChange = vi.fn();
    const { container } = render(
      <ActiveFilters value={new Set(['doel'])} onChange={onChange} options={options} />,
    );
    fire(container.querySelector('nldd-token')!, 'dismiss');
    expect(onChange).toHaveBeenCalledWith(new Set(['doel', 'dossier', 'effect']));
  });
});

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

describe('MenuAction', () => {
  it('runs on select', () => {
    const onClick = vi.fn();
    const { container } = render(<MenuAction text="Pauzeer" onClick={onClick} />);
    fire(container.querySelector('nldd-menu-item')!, 'select');
    expect(onClick).toHaveBeenCalledOnce();
  });
});
