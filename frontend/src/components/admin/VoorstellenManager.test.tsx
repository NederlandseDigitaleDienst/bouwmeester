import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';
import { beslisVoorstellen, getVoorstellen, type OrganisatieVoorstel } from '@/api/organisatieVoorstellen';
import { ToastProvider } from '@/contexts/ToastContext';
import { clickNldd, getByNlddText, renderWithProviders } from '@/test/utils';
import { VoorstellenManager } from './VoorstellenManager';

vi.mock('@/api/organisatieVoorstellen', () => ({ getVoorstellen: vi.fn(), beslisVoorstellen: vi.fn() }));

const voorstel = (id: string, over: Partial<OrganisatieVoorstel> = {}): OrganisatieVoorstel => ({
  id,
  soort: 'plaatsing',
  person_id: 'p1',
  person_naam: 'Kim Verzonnen',
  person_email: null,
  person_functie: null,
  eenheid_naam: 'Directie Proef',
  eenheid_onder: null,
  dienstverband: 'in_dienst',
  functie: null,
  datum: '2027-01-01',
  huidige_leidinggevende: null,
  geeft_rechten: true,
  toelichting: 'Volgens het besluit',
  bron_url: null,
  ingediend_door: 'Agent',
  ...over,
});

const vinkje = (label: string) => document.querySelector(`nldd-checkbox-field[label="${label}"]`)!;
const vink = async (label: string, checked = true) =>
  act(async () => {
    vinkje(label).dispatchEvent(new CustomEvent('change', { detail: { checked } }));
  });

async function show(...rijen: OrganisatieVoorstel[]) {
  vi.mocked(getVoorstellen).mockResolvedValue(rijen);
  renderWithProviders(<ToastProvider><VoorstellenManager /></ToastProvider>);
  await waitFor(() => expect(getByNlddText('Keur goed')).toBeInTheDocument());
}

describe('VoorstellenManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(beslisVoorstellen).mockImplementation(async (_, ids) =>
      ids.map((id) => ({ id, gelukt: true, reden: null })));
  });

  it('keurt de hele reeks in één keer goed', async () => {
    await show(voorstel('v1'), voorstel('v2', { soort: 'leidinggevende', huidige_leidinggevende: 'Sam Bedacht' }));
    expect(document.body.textContent).toContain('In plaats van Sam Bedacht');
    await vink('Alles kiezen (2)');
    clickNldd(getByNlddText('Keur goed (2)'));
    await waitFor(() => expect(beslisVoorstellen).toHaveBeenCalledWith('goedkeuren', ['v1', 'v2']));
  });

  it('kiest niets vooraf en zegt dat er iets gekozen moet worden', async () => {
    await show(voorstel('v1'));
    clickNldd(getByNlddText('Keur goed'));
    await waitFor(() => expect(document.body.textContent).toContain('Kies eerst'));
    expect(beslisVoorstellen).not.toHaveBeenCalled();
  });

  it('wijst alleen af wat gekozen is', async () => {
    await show(voorstel('v1'), voorstel('v2', { soort: 'functie', functie: 'Adviseur' }));
    await vink('Kim Verzonnen wordt Adviseur');
    clickNldd(getByNlddText('Wijs af (1)'));
    await waitFor(() => expect(beslisVoorstellen).toHaveBeenCalledWith('afwijzen', ['v2']));
  });

  it('zegt bij het voorstel waarom het niet doorging', async () => {
    vi.mocked(beslisVoorstellen).mockResolvedValue([{ id: 'v1', gelukt: false, reden: 'Intussen gewijzigd.' }]);
    await show(voorstel('v1'));
    await vink('Alles kiezen (1)');
    clickNldd(getByNlddText('Keur goed (1)'));
    await waitFor(() => expect(document.body.textContent).toContain('Niet doorgevoerd: Intussen gewijzigd.'));
  });
});
