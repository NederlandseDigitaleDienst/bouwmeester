import { useCallback, useRef } from 'react';
import { ChoiceMenuButton, type ChoiceOption } from '@/components/nldd/ChoiceMenuButton';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { useIntentWithin } from '@/hooks/useIntent';
import { useIsPhone } from '@/hooks/useMediaQuery';

/** More tabs than this do not fit a phone with their labels whole. */
const MAX_PHONE_TABS = 3;

interface SectionTabsProps<T extends string> {
  value: T;
  options: ChoiceOption<T>[];
  onChange: (value: T) => void;
  accessibleLabel: string;
  /** Called when someone is about to choose, see `useIntent`. */
  onIntent?: (value: T) => void;
}

/**
 * The sections of a page. A tab bar, and on a phone with more than three
 * sections a button with the current one, whose menu holds them all.
 */
export function SectionTabs<T extends string>({ onIntent, ...props }: SectionTabsProps<T>) {
  const phone = useIsPhone();
  if (phone && props.options.length > MAX_PHONE_TABS) return <ChoiceMenuButton {...props} />;
  return <Tabs {...props} onIntent={onIntent} />;
}

function Tabs<T extends string>({ value, options, onChange, accessibleLabel, onIntent }: SectionTabsProps<T>) {
  const ref = useRef<HTMLElement>(null);
  const handleTabChange = useCallback(
    (event: Event) => {
      const item = (event as CustomEvent<{ item?: HTMLElement }>).detail?.item;
      const next = options.find((o) => o.value === item?.dataset.tabId);
      if (next) onChange(next.value);
    },
    [options, onChange],
  );
  useNlddEvent(ref, 'tab-change', handleTabChange);
  useIntentWithin(ref, (tab) => tab.dataset.tabId, (tab) => onIntent?.(tab as T));

  return (
    <nldd-tab-bar ref={ref} variant="text" accessible-label={accessibleLabel}>
      {options.map((o) => (
        <nldd-tab-bar-item key={o.value} text={o.label} data-tab-id={o.value} current={orUndef(o.value === value)}>
          {o.count ? <nldd-badge slot="badge" size="sm" color="critical" number={o.count} accessible-label={`${o.count} te beoordelen`} /> : null}
        </nldd-tab-bar-item>
      ))}
    </nldd-tab-bar>
  );
}
