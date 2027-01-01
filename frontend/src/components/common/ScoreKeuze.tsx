import { Select } from './Select';

const SCORES = [
  // A real choice: a score may be taken away again.
  { value: '', label: '-' },
  ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) })),
];

/** A score from 1 to 5, or none. */
export function ScoreKeuze({ label, value, onChange, disabled, size }: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
}) {
  return (
    <Select
      label={label}
      width="full"
      size={size}
      options={SCORES}
      value={value == null ? '' : String(value)}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      disabled={disabled}
      compact
    />
  );
}
