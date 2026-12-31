import type { MultiSelectOption } from '@/components/common/MultiSelect';

/** One value a filter is set to, with the way back. */
export interface ActiveFilter {
  text: string;
  onClear: () => void;
}

/**
 * What a filter with several values lets through, for `PageToolbar`'s `active`.
 * Nothing while the filter does not narrow the list. Taking the last value
 * away brings everything back instead of leaving an empty list.
 */
export function activeValues(
  value: Set<string>,
  onChange: (value: Set<string>) => void,
  options: MultiSelectOption[],
): ActiveFilter[] {
  const active = options.filter((o) => value.has(o.value));
  if (active.length === 0 || active.length === options.length) return [];
  return active.map((option) => ({
    text: option.label,
    onClear: () => {
      const next = new Set(value);
      next.delete(option.value);
      onChange(next.size > 0 ? next : new Set(options.map((o) => o.value)));
    },
  }));
}

/** The same for a filter with one value, where '' is the filter being off. */
export function activeValue(
  label: string,
  value: string | undefined,
  onChange: (value: string) => void,
  options: MultiSelectOption[],
): ActiveFilter[] {
  if (!value) return [];
  const chosen = options.find((o) => o.value === value)?.label ?? value;
  return [{ text: `${label}: ${chosen}`, onClear: () => onChange('') }];
}
