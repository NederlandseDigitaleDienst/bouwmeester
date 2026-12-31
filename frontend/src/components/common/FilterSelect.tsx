import type { ReactNode } from 'react';
import { useIsCompact } from '@/hooks/useMediaQuery';
import { ChoiceGroup } from './FilterOptions';
import { Select } from './Select';

/**
 * The place of one filter in a `PageToolbar`: beside the others, as wide as
 * there is room up to a limit, and the full line in the sheet.
 */
export function FilterSlot({ width = '160px', children }: { width?: string; children: ReactNode }) {
  const compact = useIsCompact();
  if (compact) return <nldd-container>{children}</nldd-container>;
  return <nldd-container grow width={width} max-width="208px">{children}</nldd-container>;
}

/** Up to this many options are all in view in the sheet; more go in a dropdown. */
export const MAX_ROWS = 7;

/**
 * A filter with one value. In the bar the label is only there for a screen
 * reader, so the first option has to say what it is about: "Alle statussen".
 */
export function FilterSelect({ label, value, onChange, options, width }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  /** The least it needs, for longer names. */
  width?: string;
}) {
  const compact = useIsCompact();
  if (compact && options.length <= MAX_ROWS) return <ChoiceGroup title={label} value={value} onChange={onChange} options={options} />;
  return (
    <FilterSlot width={width}>
      <Select
        {...(compact ? { label, compact: true } : { 'aria-label': label })}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        options={options}
      />
    </FilterSlot>
  );
}
