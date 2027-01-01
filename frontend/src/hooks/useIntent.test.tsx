import { fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SectionTabs } from '@/components/common/SectionTabs';
import { ViewToggle } from '@/components/common/ViewToggle';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const options = [
  { value: 'leads', label: 'Leads' },
  { value: 'updates', label: 'Updates' },
];

it('says which tab someone rests on, not the ones the pointer passes', () => {
  const onIntent = vi.fn();
  const { container } = render(<SectionTabs value="leads" options={options} onChange={() => {}} onIntent={onIntent} accessibleLabel="Onderdeel" />);
  const [leads, updates] = container.querySelectorAll('nldd-tab-bar-item');
  fireEvent.pointerOver(leads);
  fireEvent.pointerOver(updates);
  vi.runAllTimers();
  expect(onIntent.mock.calls).toEqual([['updates']]);
});

it('knows the value of a view, which the real item holds as a property only', () => {
  const onIntent = vi.fn();
  const { container } = render(<ViewToggle variant="text" value="leads" options={options} onChange={() => {}} onIntent={onIntent} />);
  const item = container.querySelectorAll('nldd-segmented-control-item')[1];
  item.removeAttribute('value');
  Object.assign(item, { value: 'updates' });
  fireEvent.pointerDown(item);
  vi.runAllTimers();
  expect(onIntent).toHaveBeenCalledWith('updates');
});
