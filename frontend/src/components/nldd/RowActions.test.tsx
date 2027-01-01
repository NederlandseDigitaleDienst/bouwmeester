import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RowActions } from './RowActions';

const actions = [{ text: 'Omhoog', onSelect: vi.fn() }];

it('puts its menu in the window the row is in, where it can be used', () => {
  const { container } = render(
    <nldd-sheet>
      <nldd-list><nldd-list-item><RowActions rowName="Rapport" actions={actions} /></nldd-list-item></nldd-list>
    </nldd-sheet>,
  );
  expect(container.querySelector('nldd-sheet > nldd-menu')).not.toBeNull();
  expect(container.querySelector('nldd-list nldd-menu')).toBeNull();
});

it('puts it beside the page otherwise', () => {
  render(<nldd-list><nldd-list-item><RowActions rowName="Rapport" actions={actions} /></nldd-list-item></nldd-list>);
  expect(document.querySelector('body > nldd-menu')).not.toBeNull();
});
