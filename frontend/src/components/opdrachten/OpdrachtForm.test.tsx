import { fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/utils';
import type { Opdracht } from '@/types';
import { OpdrachtForm } from './OpdrachtForm';

const { apiPut } = vi.hoisted(() => ({ apiPut: vi.fn() }));
vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  apiGet: vi.fn().mockResolvedValue([]),
  apiPut,
}));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPerson: null }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showError: vi.fn() }) }));
vi.mock('@/components/common/RichTextFormField', () => ({ RichTextFormField: () => null }));
vi.mock('./NieuwInstrumentDialog', () => ({ NieuwInstrumentDialog: () => null }));

const opdracht = (extra: Partial<Opdracht> = {}) =>
  ({ id: 'o1', type: 'opdracht', titel: 'Import', begrotingsjaar: 2026, status: 'actief', ...extra }) as Opdracht;

function open(o: Opdracht) {
  const onSuccess = vi.fn();
  const { container } = renderWithProviders(<OpdrachtForm opdracht={o} onClose={vi.fn()} onSuccess={onSuccess} />);
  return { container, onSuccess, submit: () => fireEvent.submit(container.querySelector('form')!) };
}

beforeEach(() => {
  apiPut.mockReset().mockResolvedValue({});
});

describe('OpdrachtForm', () => {
  it('only offers the relations the backend accepts', () => {
    const { container } = open(opdracht());
    const values = [...container.querySelectorAll('option')].map((option) => option.value);
    expect(values).toEqual(expect.arrayContaining(['draagt_bij_aan', 'bekostigt']));
    expect(values).not.toContain('gerelateerd');
  });

  it('saves an imported opdracht that has no instrument yet', async () => {
    const { submit, onSuccess } = open(opdracht());
    submit();
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(apiPut.mock.calls[0][1]).toMatchObject({ instrument_id: null });
  });

  it('refuses an end before the start', () => {
    const { submit, container } = open(opdracht({ instrument_id: 'i1', startdatum: '2027-01-02', einddatum: '2027-01-01' }));
    submit();
    expect(apiPut).not.toHaveBeenCalled();
    expect(container.querySelector('nldd-banner')?.getAttribute('text')).toBe('De einddatum ligt voor de startdatum.');
  });

  it('does not ask for a node to save, and takes cents', () => {
    const { container } = open(opdracht({ budget: 1234.56 }));
    const field = (label: string) => container.querySelector(`nldd-form-field[label="${label}"]`);
    expect(field('Node')?.querySelector('[required]')).toBeNull();
    const budget = field('Budget')?.querySelector('nldd-number-field');
    expect(budget?.getAttribute('step')).toBe('0.01');
    expect(budget?.getAttribute('min')).toBe('0');
  });
});
