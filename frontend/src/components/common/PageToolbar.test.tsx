import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { useUIStore } from '@/store/ui';
import { FilterSelect } from './FilterSelect';
import { PageToolbar } from './PageToolbar';
import { ViewToggle } from './ViewToggle';

function setWidth(width: number) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const max = Number(/max-width: (\d+)px/.exec(query)?.[1] ?? 0);
    return { matches: width <= max, media: query, addEventListener: () => {}, removeEventListener: () => {} } as unknown as MediaQueryList;
  });
}

const onAdd = vi.fn();
const onClear = vi.fn();
const bar = () =>
  render(
    <PageToolbar
      search={{ value: '', onChange: vi.fn(), label: 'Zoek in taken' }}
      filters={<FilterSelect label="Status" value="open" onChange={vi.fn()} options={[{ value: '', label: 'Alle statussen' }, { value: 'open', label: 'Open' }]} />}
      active={[{ text: 'Status: Open', onClear }]}
      found="1 taak"
      view={<ViewToggle value="list" onChange={vi.fn()} options={[{ value: 'list', label: 'Lijst', icon: 'bullet-list' }, { value: 'board', label: 'Bord', icon: 'columns-3' }]} />}
      actions={[{ text: 'Downloaden', icon: 'download', onSelect: vi.fn() }]}
      add={{ text: 'Nieuwe taak', onClick: onAdd }}
    />,
  ).container;

/** The controls in the order they are in, by tag and name. */
const controls = (container: HTMLElement) =>
  [...container.querySelectorAll('nldd-search-field, nldd-dropdown, nldd-segmented-control, nldd-icon-button, nldd-button')].map(
    (el) => `${el.tagName.toLowerCase().slice(5)} ${el.getAttribute('accessible-label') ?? el.getAttribute('text') ?? ''}`.trim(),
  );

afterEach(() => {
  vi.restoreAllMocks();
  act(() => useUIStore.getState().setPhoneAction(null));
});

describe('PageToolbar', () => {
  it('has everything in place on a wide screen', () => {
    setWidth(1366);
    const container = bar();
    expect(controls(container)).toEqual([
      'search-field Zoek in taken',
      'dropdown',
      'segmented-control Weergave',
      'icon-button Meer acties',
      'button Nieuwe taak',
    ]);
    expect(container.querySelector('nldd-token')?.getAttribute('text')).toBe('Status: Open');
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe('1 taak');
  });

  it('is one line of icon buttons on a phone, with the add button in the title bar', () => {
    setWidth(412);
    const container = bar();
    expect(controls(container)).toEqual([
      'search-field Zoek in taken',
      'icon-button Filters (1)',
      'icon-button Lijst, weergave kiezen',
      'icon-button Meer acties',
    ]);
    const action = useUIStore.getState().phoneAction;
    expect(action?.text).toBe('Nieuwe taak');
    action?.onClick();
    expect(onAdd).toHaveBeenCalledTimes(1);
    container.querySelector('nldd-token')!.dispatchEvent(new CustomEvent('dismiss'));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('leaves the count out while nothing narrows the list', () => {
    setWidth(1366);
    const { container } = render(<PageToolbar search={{ value: '', onChange: vi.fn(), label: 'Zoek' }} found="3 taken" />);
    expect(container.querySelector('[aria-live]')).toBeNull();
  });

  it('shows a short filter in the sheet as rows', () => {
    setWidth(412);
    const { container } = render(<FilterSelect label="Status" value="" onChange={vi.fn()} options={[{ value: '', label: 'Alle' }, { value: 'open', label: 'Open' }]} />);
    expect(container.querySelectorAll('nldd-list-item')).toHaveLength(2);
    expect(container.querySelector('nldd-dropdown')).toBeNull();
  });

  it('keeps the add button in that line on a tablet', () => {
    setWidth(820);
    expect(controls(bar()).at(-1)).toBe('button Nieuwe taak');
  });
});
