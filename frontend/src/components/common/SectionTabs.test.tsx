import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { SectionTabs } from './SectionTabs';
import { FilterPanel } from './FilterPanel';

function setPhone(phone: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({ matches: phone && query.startsWith('(max-width'), media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
  );
}

const options = ['Leads', 'Backlog', 'Updates', 'Mensen'].map((label) => ({ value: label.toLowerCase(), label }));
const tabs = (n: number, onChange = () => {}) =>
  render(<SectionTabs value="leads" options={options.slice(0, n)} onChange={onChange} accessibleLabel="Onderdeel" />).container;

afterEach(() => vi.restoreAllMocks());

describe('SectionTabs', () => {
  it('is a tab bar on a wide screen', () => {
    setPhone(false);
    expect(tabs(4).querySelectorAll('nldd-tab-bar-item')).toHaveLength(4);
  });

  it('keeps a few tabs on a phone', () => {
    setPhone(true);
    expect(tabs(3).querySelectorAll('nldd-tab-bar-item')).toHaveLength(3);
  });

  it('becomes a menu on a phone when the tabs do not fit, and reports the choice', () => {
    setPhone(true);
    const onChange = vi.fn();
    const container = tabs(4, onChange);
    expect(container.querySelector('nldd-tab-bar')).toBeNull();
    const items = container.querySelectorAll('nldd-menu-item');
    expect(items).toHaveLength(4);
    items[2].dispatchEvent(new CustomEvent('select'));
    expect(onChange).toHaveBeenCalledWith('updates');
    // The current one again is no change.
    items[0].dispatchEvent(new CustomEvent('select'));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('FilterPanel', () => {
  it('shows the filters in place on a wide screen, and behind a button with the count on a phone', () => {
    setPhone(false);
    const wide = render(<FilterPanel activeCount={2}><p>veld</p></FilterPanel>).container;
    expect(wide.querySelector('nldd-button')).toBeNull();
    setPhone(true);
    const phone = render(<FilterPanel activeCount={2}><p>veld</p></FilterPanel>).container;
    expect(phone.querySelector('nldd-icon-button')?.getAttribute('accessible-label')).toBe('Filters (2)');
  });
});
