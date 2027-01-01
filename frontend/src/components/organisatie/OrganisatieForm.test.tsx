import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrganisatieEenheid } from '@/types';
import { todayISO } from '@/utils/dates';
import { OrganisatieForm } from './OrganisatieForm';

vi.mock('@/hooks/useOrganisatie', () => ({
  useOrganisatieFlat: () => ({ data: [] }),
  useOrganisatiePersonen: () => ({ data: [{ id: 'm1', naam: 'Kim Verzonnen' }, { id: 'p3', naam: 'Noor Fictief' }] }),
}));
vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true, isSuperAdmin: true }),
}));
vi.mock('@/components/common/RichTextFormField', () => ({ RichTextFormField: () => null }));
const selects = vi.hoisted(() => ({ byLabel: {} as Record<string, { onCreate?: unknown; onChange: (v: string) => void; options: { value: string }[] }> }));
vi.mock('@/components/common/CreatableSelect', () => ({
  CreatableSelect: (props: { label: string; onCreate?: unknown; onChange: (v: string) => void; options: { value: string }[] }) => {
    selects.byLabel[props.label] = props;
    return null;
  },
}));
vi.mock('@/components/common/Input', () => ({
  Input: ({ label, error, value, onChange }: {
    label: string; error?: string; value: string;
    onChange: (e: { target: { value: string } }) => void;
  }) => (
    <label>
      {label}
      <input value={value} onChange={onChange} />
      {error}
    </label>
  ),
}));
vi.mock('@/components/common/Modal', () => ({
  Modal: ({ children, footer }: { children: React.ReactNode; footer: React.ReactNode }) => (
    <>{children}{footer}</>
  ),
}));
vi.mock('@/components/nldd/NlddButton', () => ({
  NlddButton: ({ text, onClick }: { text: string; onClick: () => void }) => (
    <button onClick={onClick}>{text}</button>
  ),
}));

const eenheid = {
  id: 'e1', naam: 'Directie Oud', type: 'directie', parent_id: 'p1',
  managers: [{ id: 'm1', naam: 'Kim Verzonnen' }, { id: 'm2', naam: 'Sam Bedacht' }],
} as unknown as OrganisatieEenheid;

async function type(label: string, value: string) {
  const { fireEvent } = await import('@testing-library/react');
  act(() => { fireEvent.change(screen.getByLabelText(new RegExp(label)), { target: { value } }); });
}

describe('OrganisatieForm', () => {
  const onSubmit = vi.fn();
  beforeEach(() => {
    onSubmit.mockClear();
    render(<OrganisatieForm open onClose={() => {}} onSubmit={onSubmit} editData={eenheid} />);
  });

  it('asks since when only once the name, place or manager changes', async () => {
    expect(screen.queryByLabelText(/Ingangsdatum/)).toBeNull();
    act(() => screen.getByText('Bewaar').click());
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('wijzig_datum');

    await type('Naam', 'Directie Nieuw');
    act(() => screen.getByText('Bewaar').click());
    expect(onSubmit.mock.calls[1][0].wijzig_datum).toBe(todayISO());
  });

  it('offers the known types and no way to make one up', () => {
    expect(selects.byLabel.Type.onCreate).toBeUndefined();
    expect(selects.byLabel.Type.options.map((o) => o.value)).toContain('directoraat_generaal');
  });

  it('adds and takes off managers one by one, and leaves the others', () => {
    // Who leads it already is not offered again.
    expect(selects.byLabel['Leidinggevende toevoegen'].options.map((o) => o.value)).toEqual(['p3']);
    act(() => selects.byLabel['Leidinggevende toevoegen'].onChange('p3'));
    act(() => void document.querySelector('nldd-token[text="Kim Verzonnen"]')!.dispatchEvent(new CustomEvent('dismiss')));
    act(() => screen.getByText('Bewaar').click());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ add_manager_ids: ['p3'], remove_manager_ids: ['m1'], wijzig_datum: todayISO() });
  });

  it('refuses a date after today', async () => {
    await type('Naam', 'Directie Nieuw');
    await type('Ingangsdatum', '2999-01-01');
    act(() => screen.getByText('Bewaar').click());
    expect(screen.getByText(/mag niet na vandaag liggen/)).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
