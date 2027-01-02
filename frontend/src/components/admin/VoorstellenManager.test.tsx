import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';
import { beslisVoorstellen, geefVoorstellenDoor, getVoorstellen, type OrganisatieVoorstel } from '@/api/organisatieVoorstellen';
import { ToastProvider } from '@/contexts/ToastContext';
import { clickNldd, getByNlddText, renderWithProviders } from '@/test/utils';
import { VoorstellenManager } from './VoorstellenManager';

vi.mock('@/api/organisatieVoorstellen', () => ({ getVoorstellen: vi.fn(), beslisVoorstellen: vi.fn(), geefVoorstellenDoor: vi.fn() }));
const wie = vi.hoisted(() => ({ isSuperAdmin: true }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => wie }));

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
  in_dienst_bij: null,
  functietitel: null,
  functie: null,
  naam: null,
  email: null,
  wijzigingen: null,
  datum: '2027-01-01',
  eind_datum: null,
  andere_leidinggevenden: [],
  andere_plekken: [],
  geeft_rechten: true,
  op_toegangslijst: null,
  ligt_bij: null,
  kan_naar: [],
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
    wie.isSuperAdmin = true;
    vi.mocked(geefVoorstellenDoor).mockImplementation(async (ids) =>
      ids.map((id) => ({ id, gelukt: true, reden: null })));
    vi.mocked(beslisVoorstellen).mockImplementation(async (_, ids) =>
      ids.map((id) => ({ id, gelukt: true, reden: null })));
  });

  it('keurt de hele reeks in één keer goed', async () => {
    await show(voorstel('v1'), voorstel('v2', { soort: 'leidinggevende', andere_leidinggevenden: ['Sam Bedacht'] }));
    expect(document.body.textContent).toContain('Naast Sam Bedacht');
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
    await vink('De functie van Kim Verzonnen wordt Adviseur');
    clickNldd(getByNlddText('Wijs af (1)'));
    await waitFor(() => expect(beslisVoorstellen).toHaveBeenCalledWith('afwijzen', ['v2']));
  });

  it('zet voorstellen met dezelfde reden bij elkaar en kiest ze samen', async () => {
    const werkgever = { soort: 'plaatsing_wijzigen', toelichting: 'Op opdracht, in dienst bij ODI', wijzigingen: { werkgever: [null, 'ODI'] } } as const;
    await show(
      voorstel('v1', werkgever as never),
      voorstel('v2'),
      voorstel('v3', { ...werkgever, person_naam: 'Sam Bedacht' } as never),
    );
    expect(document.body.textContent!.split('Op opdracht, in dienst bij ODI')).toHaveLength(2);
    expect(document.body.textContent).toContain('In dienst bij: ODI');
    await vink('Deze 2 samen kiezen');
    clickNldd(getByNlddText('Keur goed (2)'));
    await waitFor(() => expect(beslisVoorstellen).toHaveBeenCalledWith('goedkeuren', ['v1', 'v3']));
  });

  it('zegt bij een adres of iemand er meteen mee kan inloggen', async () => {
    await show(
      voorstel('v1', { soort: 'email_toevoegen', email: 'kim@voorbeeld.nl', op_toegangslijst: true }),
      voorstel('v2', { soort: 'email_toevoegen', email: 'sam@voorbeeld.nl', op_toegangslijst: false }),
    );
    expect(document.body.textContent).toContain('staat op de toegangslijst: wie ermee inlogt');
    expect(document.body.textContent).toContain('staat niet op de toegangslijst en komt er ook niet op');
  });

  it('zegt bij het voorstel waarom het niet doorging', async () => {
    vi.mocked(beslisVoorstellen).mockResolvedValue([{ id: 'v1', gelukt: false, reden: 'Intussen gewijzigd.' }]);
    await show(voorstel('v1'));
    await vink('Alles kiezen (1)');
    clickNldd(getByNlddText('Keur goed (1)'));
    await waitFor(() => expect(document.body.textContent).toContain('Niet doorgevoerd: Intussen gewijzigd.'));
  });

  const sam = { id: 'sam', naam: 'Sam Bedacht', mattermost: false };
  const noa = { id: 'noa', naam: 'Noa Fictief', mattermost: true };

  it('geeft gekozen voorstellen door aan wie over allemaal kan beslissen', async () => {
    await show(voorstel('v1', { kan_naar: [sam, noa] }), voorstel('v2', { kan_naar: [sam] }));
    await vink('Alles kiezen (2)');
    clickNldd(getByNlddText('Geef door (2)'));
    await waitFor(() => expect(getByNlddText('Geef door')).toBeInTheDocument());
    expect(document.body.textContent).toContain('Sam Bedacht');
    expect(document.body.textContent).not.toContain('Noa Fictief');
    expect(document.body.textContent).toContain('heeft Mattermost niet gekoppeld');
    clickNldd(getByNlddText('Geef door'));
    await waitFor(() => expect(geefVoorstellenDoor).toHaveBeenCalledWith(['v1', 'v2'], 'sam'));
  });

  it('zegt het als niemand anders over de keuze kan beslissen', async () => {
    await show(voorstel('v1', { kan_naar: [sam] }), voorstel('v2', { kan_naar: [noa] }));
    await vink('Alles kiezen (2)');
    clickNldd(getByNlddText('Geef door (2)'));
    await waitFor(() => expect(document.body.textContent).toContain('Niemand anders kan over deze keuze beslissen'));
  });

  it('zet wat bij een ander ligt apart, en haalt het terug', async () => {
    await show(voorstel('v1'), voorstel('v2', { ligt_bij: sam }), voorstel('v3', { ligt_bij: sam }));
    expect(vinkje('Alles kiezen (1)')).toBeInTheDocument();
    expect(document.querySelector('nldd-text-cell[text="2 voorstellen bij Sam Bedacht"]')).toBeInTheDocument();
    clickNldd(getByNlddText('Haal terug'));
    await waitFor(() => expect(geefVoorstellenDoor).toHaveBeenCalledWith(['v2', 'v3'], null));
  });

  it('laat wie gevraagd is zelf niets doorgeven', async () => {
    wie.isSuperAdmin = false;
    await show(voorstel('v1'));
    expect(document.querySelector('nldd-button[text="Geef door"]')).toBeNull();
    expect(document.body.textContent).toContain('je bent gevraagd erover te beslissen');
  });
});
