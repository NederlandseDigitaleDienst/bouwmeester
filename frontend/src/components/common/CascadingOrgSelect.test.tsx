import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/utils';
import { CascadingOrgSelect } from './CascadingOrgSelect';

const { tree } = vi.hoisted(() => ({
  tree: ['A', 'B'].map((m) => ({
    id: m,
    naam: `Ministerie ${m}`,
    type: 'ministerie',
    children: [{ id: `${m}1`, naam: `Directie ${m}1`, type: 'directie', children: [] }],
  })),
}));
vi.mock('@/hooks/useOrganisatie', () => ({
  useOrganisatieTree: () => ({ data: tree, isLoading: false }),
  useCreateOrganisatieEenheid: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('./CreatableSelect', () => ({
  CreatableSelect: (p: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) => (
    <select value={p.value} onChange={(e) => p.onChange(e.target.value)}>
      <option value="" />
      {p.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  ),
}));

const chosen = () => screen.getAllByRole<HTMLSelectElement>('combobox').map((s) => s.value);
const kies = (level: number, value: string) =>
  fireEvent.change(screen.getAllByRole('combobox')[level], { target: { value } });

function Veld({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <CascadingOrgSelect value={value} onChange={setValue} minDepth={2} allowCreate={false} />
      <output>{value}</output>
      <button onClick={() => setValue('')}>leeg</button>
    </>
  );
}

describe('CascadingOrgSelect', () => {
  it('keeps the first level when it changes after a complete choice', () => {
    renderWithProviders(<Veld />);
    kies(0, 'A');
    kies(1, 'A1');
    expect(screen.getByRole('status')).toHaveTextContent('A1');
    kies(0, 'B');
    expect(chosen()).toEqual(['B', '']);
    kies(1, 'B1');
    expect(screen.getByRole('status')).toHaveTextContent('B1');
  });

  it('empties when the form around it does', () => {
    renderWithProviders(<Veld initial="A1" />);
    expect(chosen()).toEqual(['A', 'A1']);
    fireEvent.click(screen.getByText('leeg'));
    expect(chosen()).toEqual(['']);
  });
});
