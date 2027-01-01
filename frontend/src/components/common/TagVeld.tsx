import { useEffect, useRef } from 'react';
import { useNlddEvent } from '@/components/nldd/events';

/**
 * Tags as an `nldd-token-field`: the chosen ones are tokens to take away, the
 * menu offers the rest, and typed text that matches nothing is a new tag (it
 * comes back as it was typed).
 *
 * `.values` is a live property, not an attribute, so it is written only when it
 * differs from what should be there, never while someone is choosing.
 */
export function TagVeld({ values, tags, onChange }: {
  /** The chosen ones, as the value of a tag in `tags` or a name of their own. */
  values: string[];
  tags: { value: string; naam: string }[];
  /** What is chosen now. Return `false` when that is not allowed: the field goes back. */
  onChange: (values: string[]) => void | false;
}) {
  const ref = useRef<HTMLElement & { values?: string[] }>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const current = el.values ?? [];
    if (current.length !== values.length || !values.every((v) => current.includes(v))) el.values = values;
  }, [values]);

  useNlddEvent(ref, 'change', (event) => {
    const next = (event as CustomEvent<{ values?: string[] }>).detail?.values ?? [];
    if (onChange(next.map((v) => v.trim()).filter(Boolean)) === false && ref.current) ref.current.values = values;
  });

  return (
    <nldd-token-field ref={ref} placeholder="Zoek of typ een tag..." allow-custom accessible-label="Tags">
      <nldd-menu>
        {tags.map((tag) => (
          <nldd-menu-item key={tag.value} value={tag.value} text={tag.naam} />
        ))}
      </nldd-menu>
    </nldd-token-field>
  );
}
