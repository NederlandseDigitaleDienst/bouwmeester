import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ApiError } from '@/api/client';
import { eventValue, useNlddEvent } from '@/components/nldd/events';

function extractCreateErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) {
      return 'Geen rechten om dit aan te maken.';
    }
    const body = err.body as Record<string, unknown> | undefined;
    if (body && typeof body.detail === 'string') return body.detail;
    return `Aanmaken niet gelukt (${err.status})`;
  }
  if (err instanceof Error && err.message) return err.message;
  return 'Aanmaken niet gelukt';
}

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

/** From this many options on, a closed field keeps them out of the page. */
const MANY_OPTIONS = 50;

/** What someone does first with a field, whichever way they reach it. */
const FIRST_TOUCH = ['pointerdown', 'focusin', 'click', 'input'] as const;

interface CreatableSelectProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  onCreate?: (text: string) => Promise<string | null>;
  createLabel?: string;
  error?: string;
  disabled?: boolean;
  /**
   * The field always has a value. Clearing it does not reach the caller: the
   * chosen value comes back when the user leaves the field without a new one.
   */
  required?: boolean;
  /** For a filter: no "Optioneel" behind the label. */
  hideOptional?: boolean;
  /** Called when the search query changes (for API-driven filtering) */
  onQueryChange?: (query: string) => void;
  /**
   * When false, skip client-side filtering — show options as-is.
   * Use this when options are already filtered by an API call.
   * @default true
   */
  filterLocally?: boolean;
  /** Text to display when no option is selected (e.g. after creating a new item) */
  displayValue?: string;
  /**
   * Called when the user clears the selection. Without it, clearing an optional
   * field calls `onChange('')`.
   */
  onClear?: () => void;
  /** Message to show when the dropdown is open but has no results */
  emptyMessage?: string;
  /** When false, hide the search input and show a plain dropdown. @default true */
  searchable?: boolean;
}

/**
 * A select you can type into, with an option to create a value that does not
 * exist yet.
 *
 * `nldd-combo-box` owns the filtering UI, the keyboard (arrows, Home/End,
 * Enter, Escape), the ARIA combobox wiring and the clear button.
 *
 * What stays ours is the one thing the element has no opinion about: creating an
 * option that does not exist yet. `allow-custom` lets a typed value be
 * committed, and the `change` handler below decides whether that value is an
 * existing option or a new one to POST.
 *
 * `searchable={false}` still renders a combo box. The element has no read-only
 * list mode, and swapping in an `nldd-dropdown` would change the keyboard
 * behaviour between call sites that look identical — a mode, in the sense the
 * design guidelines warn about. Typing simply filters, which is not harmful.
 */
export function CreatableSelect({
  label,
  value,
  onChange,
  options,
  placeholder = 'Selecteer...',
  onCreate,
  createLabel,
  error,
  disabled,
  required,
  hideOptional,
  onQueryChange,
  filterLocally = true,
  displayValue,
  onClear,
  emptyMessage = 'Geen resultaten',
  searchable = true,
}: CreatableSelectProps) {
  const ref = useRef<HTMLElement>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [query, setQuery] = useState('');

  // Links the input's `unmet` to the validation item that explains it. Per
  // field: a form has several of these, and ids have to be unique.
  const messageId = useId();
  const fieldId = useId();

  const selected = options.find((o) => o.value === value);
  // "Alle personen", "Geen": an option for no choice at all. It is what the
  // field says while it is empty, so it shows as the placeholder. As a value it
  // would come with a button to clear what is not there.
  const emptyOption = options.find((o) => o.value === '');
  const emptyText = emptyOption?.label ?? placeholder;
  // `text` is what the input shows; it differs from `value` (an id) and has to
  // be set explicitly when populating an existing record.
  const text = (value ? selected?.label : undefined) ?? displayValue ?? '';

  const visible =
    filterLocally && query
      ? options.filter(
          (o) =>
            o.label.toLowerCase().includes(query.toLowerCase()) ||
            o.description?.toLowerCase().includes(query.toLowerCase()),
        )
      : options;

  // Every option is an element. A page with a field per row and a few hundred
  // people to choose from had more than ten thousand of them, all hidden. So a
  // long list is not there until someone touches the field. In the capture
  // phase and at once: the combo box reads its options in the same event.
  const [touched, setTouched] = useState(false);
  const waiting = !touched && searchable && options.length > MANY_OPTIONS;
  useEffect(() => {
    const el = ref.current;
    if (!waiting || !el) return;
    const touch = () => flushSync(() => setTouched(true));
    FIRST_TOUCH.forEach((type) => el.addEventListener(type, touch, { capture: true, once: true }));
    return () => FIRST_TOUCH.forEach((type) => el.removeEventListener(type, touch, { capture: true }));
  }, [waiting]);
  const rendered = !waiting ? visible : selected ? [selected] : [];

  // Keep the element in step with the selection. The element also changes its
  // own value and text, on every choice and on the clear button, so those
  // have to be put back where they differ from what the caller holds.
  const [commits, setCommits] = useState(0);
  const sync = useCallback(() => {
    const el = ref.current as (HTMLElement & { text?: string; value?: string }) | null;
    if (!el) return;
    if (el.value !== value) el.value = value;
    if (el.text !== text) el.text = text;
  }, [value, text]);
  useEffect(sync, [sync, commits]);

  const clear = useCallback(() => {
    if (onClear) onClear();
    else onChange('');
  }, [onClear, onChange]);

  const handleInput = useCallback(
    (event: Event) => {
      // Two `input` events reach the host per keystroke: the combo box's own
      // CustomEvent with `detail.value`, and after it the native InputEvent
      // from the inner <input>, which is composed and so crosses the shadow
      // boundary. The native one carries no value, so reading it reset the
      // query to '' straight after every keystroke (typing filtered nothing)
      // and, on a field with a value, fired onClear as if it had been emptied.
      if (!(event instanceof CustomEvent)) return;
      const next = eventValue(event);
      setQuery(next);
      onQueryChange?.(next);
      if (next === '' && value && onClear) onClear();
    },
    [onQueryChange, onClear, value],
  );

  const handleChange = useCallback(
    async (event: Event) => {
      const committed = eventValue(event);
      setCreateError(null);

      // An existing option: commit its id.
      const match = options.find((o) => o.value === committed || o.label === committed);
      if (match) {
        onChange(match.value);
        setQuery('');
        if (!match.value) setCommits((n) => n + 1);
        return;
      }

      if (!committed) {
        setQuery('');
        // Leave a required field empty while the user types something else;
        // the blur handler below puts the value back.
        if (required) return;
        clear();
        setCommits((n) => n + 1);
        return;
      }

      // Anything else is a new value the user typed. Only create when the caller
      // supports it; otherwise ignore, so a typo cannot silently clear a field.
      if (!onCreate) return;

      setIsCreating(true);
      try {
        const created = await onCreate(committed);
        if (created) {
          onChange(created);
          setQuery('');
        }
      } catch (err) {
        setCreateError(extractCreateErrorMessage(err));
      } finally {
        setIsCreating(false);
        setCommits((n) => n + 1);
      }
    },
    [options, onChange, onCreate, clear, required],
  );

  useNlddEvent(ref, 'input', handleInput);
  useNlddEvent(ref, 'change', handleChange);
  useNlddEvent(ref, 'focusout', () => {
    if ((ref.current as (HTMLElement & { text?: string }) | null)?.text === '') sync();
  });

  // The `searchable={false}` branch below renders an nldd-dropdown, which
  // needs its own listener: it stops the slotted select's native `change` and
  // re-emits a CustomEvent from the host, so React's onChange on the select
  // never fires and picking an option does nothing at all.
  const dropdownRef = useRef<HTMLElement>(null);
  useNlddEvent(dropdownRef, 'change', (event) => {
    const next = eventValue(event);
    if (next) onChange(next);
    else clear();
  });

  const message = createError ?? error;

  const comboBox = (
    <nldd-combo-box
      ref={ref}
      value={value}
      text={text}
      placeholder={emptyText}
      max-items={8}
      {...(onCreate ? { 'allow-custom': true } : {})}
      {...(disabled || isCreating ? { disabled: true } : {})}
      {...(required ? { required: true } : {})}
      {...(message ? { invalid: true, unmet: messageId } : {})}
      {...(label ? {} : { id: fieldId, 'accessible-label': emptyText })}
    >
      <nldd-menu>
        {rendered.map((option) => (
          <nldd-menu-item
            key={option.value}
            value={option.value}
            text={option.label}
            {...(option.description ? { details: option.description } : {})}
          />
        ))}
        {!waiting && visible.length === 0 && (
          <nldd-menu-item value="" text={emptyMessage} disabled />
        )}
      </nldd-menu>
    </nldd-combo-box>
  );

  /**
   * A plain list, for `searchable={false}`.
   *
   * Not a combo box with filtering switched off. A combo box is, in its own
   * words, "a text input with autocomplete", so a short filter would show its
   * own value as truncated, spell-checked, editable text with a clear button
   * beside it. A select is a different control, and that is what
   * `searchable={false}` is asking for.
   *
   * nldd-dropdown wraps a native <select>, so the browser owns the keyboard,
   * the form value and the accessibility, including type-to-jump. Nothing is
   * lost against typing-to-filter on a list this short.
   */
  const dropdown = (
    <nldd-dropdown
      ref={dropdownRef}
      {...(disabled || isCreating ? { disabled: true } : {})}
      {...(required ? { required: true } : {})}
      {...(message ? { invalid: true, unmet: messageId } : {})}
      {...(label ? {} : { id: fieldId, 'accessible-label': emptyText })}
    >
      {/* No React onChange here: the dropdown calls stopPropagation() on the
          slotted select's native `change` and re-emits its own CustomEvent, so
          a handler bound to the select never runs. The listener sits on the
          dropdown instead (see the useNlddEvent above). */}
      <select value={value ?? ''} disabled={disabled || isCreating} onChange={() => {}}>
        {/* No empty choice where the caller has its own, or where the field
            cannot be empty and already has a value. */}
        {!emptyOption && !(required && value) && <option value="">{placeholder}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </nldd-dropdown>
  );

  const control = searchable ? comboBox : dropdown;

  // Always there, as in Input.
  const reasons = (forId?: string) => (
    <nldd-validation-list {...(forId ? { for: forId } : {})}>
      {/* A reason only the app can establish gets no rule of its own; it is
          named in `unmet` on the input and spelled out here. */}
      {message && <nldd-validation-item id={messageId}>{message}</nldd-validation-item>}
    </nldd-validation-list>
  );

  // Without a label there is no field to wrap it in; the control carries its
  // own accessible name in that case.
  if (!label) {
    return (
      <>
        {control}
        {message && reasons(fieldId)}
      </>
    );
  }

  return (
    <nldd-form-field label={label} {...(required || hideOptional ? {} : { optional: true })}>
      {control}
      {reasons()}
      {!message && createLabel && <nldd-text slot="help-text"><p>{createLabel}</p></nldd-text>}
    </nldd-form-field>
  );
}
