import { ChoiceMenuButton } from '@/components/nldd/ChoiceMenuButton';
import type { SortKeuze } from '@/utils/sorteer';

/** De volgorde van een lijst, in `sort` van een `PageToolbar`. Alleen het icoon, net als de weergave ernaast: de filters hebben de ruimte nodig. */
export function SortMenu<T extends string>({ value, onChange, options }: {
  value: T;
  onChange: (value: T) => void;
  options: SortKeuze<T>[];
}) {
  return (
    <ChoiceMenuButton
      value={value}
      onChange={onChange}
      options={options}
      accessibleLabel="Volgorde"
      icon="sort"
      iconOnly
      placement="bottom-end"
    />
  );
}
