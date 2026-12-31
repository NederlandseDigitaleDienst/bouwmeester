import { describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { ActionMenu } from './ActionMenu';
import { RowActions } from './RowActions';

const items = () => [...document.querySelectorAll('nldd-menu-item')];

describe('ActionMenu', () => {
  it('runs the chosen action, with its menu inside the button', () => {
    const onSelect = vi.fn();
    render(
      <ActionMenu
        accessibleLabel="Acties voor A"
        actions={[{ text: 'Bewerken', onSelect: vi.fn() }, { text: 'Verwijderen', destructive: true, onSelect }]}
      />,
    );
    expect(items().every((i) => i.closest('nldd-icon-button'))).toBe(true);
    expect(items()[1].hasAttribute('destructive')).toBe(true);
    act(() => void items()[1].dispatchEvent(new CustomEvent('select')));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('shows no button without actions', () => {
    const { container } = render(<ActionMenu accessibleLabel="Acties" actions={[]} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('RowActions', () => {
  it('keeps its menu outside the list', () => {
    const onSelect = vi.fn();
    render(<nldd-list><nldd-list-item><RowActions rowName="A" actions={[{ text: 'Openen', onSelect }]} /></nldd-list-item></nldd-list>);
    expect(items()[0].closest('nldd-list')).toBeNull();
    act(() => void items()[0].dispatchEvent(new CustomEvent('select')));
    expect(onSelect).toHaveBeenCalledOnce();
  });
});
