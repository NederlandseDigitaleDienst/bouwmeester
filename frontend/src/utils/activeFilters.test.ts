import { describe, expect, it, vi } from 'vitest';
import { activeValue, activeValues } from './activeFilters';

const options = [
  { value: 'doel', label: 'Doel' },
  { value: 'dossier', label: 'Dossier' },
  { value: 'effect', label: 'Effect' },
];

describe('activeValues', () => {
  it('is empty while the filter does not narrow the list', () => {
    expect(activeValues(new Set(['doel', 'dossier', 'effect']), vi.fn(), options)).toEqual([]);
    expect(activeValues(new Set(), vi.fn(), options)).toEqual([]);
  });

  it('takes one value away', () => {
    const onChange = vi.fn();
    const active = activeValues(new Set(['doel', 'effect']), onChange, options);
    expect(active.map((a) => a.text)).toEqual(['Doel', 'Effect']);
    active[0].onClear();
    expect(onChange).toHaveBeenCalledWith(new Set(['effect']));
  });

  it('brings everything back with the last value, instead of an empty list', () => {
    const onChange = vi.fn();
    activeValues(new Set(['doel']), onChange, options)[0].onClear();
    expect(onChange).toHaveBeenCalledWith(new Set(['doel', 'dossier', 'effect']));
  });
});

describe('activeValue', () => {
  it('names the filter and its choice, and clears it', () => {
    const onChange = vi.fn();
    expect(activeValue('Type', '', onChange, options)).toEqual([]);
    const [active] = activeValue('Type', 'doel', onChange, options);
    expect(active.text).toBe('Type: Doel');
    active.onClear();
    expect(onChange).toHaveBeenCalledWith('');
  });
});
