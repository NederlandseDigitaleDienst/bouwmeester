import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';

import { clickNldd, renderWithProviders } from '@/test/utils';
import { usePhoneNavStore } from '@/store/phoneNav';
import { AfrondKnop, DetailVenster } from './DetailVenster';
import { DatumVeld, Eigenschap, KeuzeVeld, RegelVeld, TekstVeld, Waarde } from './DetailVelden';

vi.mock('@/components/common/RichTextFormField', () => ({
  RichTextFormField: ({ label, onChange }: { label: string; onChange: (t: string) => void }) => (
    <button onClick={() => onChange('Nieuwe tekst')}>{label}</button>
  ),
}));
vi.mock('@/contexts/PersonDetailContext', () => ({ usePersonDetail: () => ({ openPersonDetail: vi.fn() }) }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPerson: null, currentPersonId: 'p1' }) }));

const knop = (text: string) => document.querySelector(`nldd-button[text="${text}"]`);

function Venster({ onClose, opslaan = async () => undefined }: { onClose: () => void; opslaan?: () => Promise<unknown> }) {
  return (
    <DetailVenster id="1" open onClose={onClose} soort="Lead" titel="Zorgtoeslag" onBewerken={() => {}} onVerwijderen={() => {}}
      stap={<AfrondKnop klaar={false} onAfronden={() => {}} onHeropenen={() => {}} />}>
      <TekstVeld label="Beschrijving" placeholder="" tekst="" bezig={false} onOpslaan={opslaan} />
    </DetailVenster>
  );
}

describe('DetailVenster', () => {
  it('heeft één potlood, in de titelbalk, in de voet de volgende stap, en Verwijderen in het menu', () => {
    renderWithProviders(<Venster onClose={vi.fn()} />);
    const teksten = [...document.querySelectorAll('nldd-button, nldd-icon-button')].map(
      (b) => b.getAttribute('text') ?? b.getAttribute('accessible-label'),
    );
    expect(teksten.filter((t) => ['Afronden', 'Verwijderen'].includes(t!))).toEqual(['Afronden']);
    expect(document.querySelector('[slot="toolbar"] nldd-menu-item[text="Verwijderen"]')).not.toBeNull();
    expect(document.querySelectorAll('nldd-icon-button[icon="pencil"], nldd-button[start-icon="pencil"]')).toHaveLength(1);
    expect(document.querySelector('nldd-icon-button[slot="toolbar"]')?.getAttribute('accessible-label')).toBe('Bewerken');
  });

  it('zet de gegevens onderaan, één per regel, met de data erachter', async () => {
    renderWithProviders(
      <DetailVenster id="1" open onClose={vi.fn()} soort="Lead" titel="Zorgtoeslag" aangemaakt="2026-10-16" bijgewerkt="2026-12-14"
        gegevens={<Eigenschap label="Organisatie"><Waarde>Gemeente Voorbeeldstad</Waarde></Eigenschap>}>
        {null}
      </DetailVenster>,
    );
    await vi.waitFor(() => expect(document.querySelectorAll('nldd-list[accessible-label="Gegevens"] nldd-list-item')).toHaveLength(3));
    const regels = [...document.querySelectorAll('nldd-list[accessible-label="Gegevens"] nldd-list-item')].map((r) => r.textContent);
    expect(regels).toEqual(['OrganisatieGemeente Voorbeeldstad', 'Aangemaakt16 oktober 2026', 'Bijgewerkt14 december 2026']);
  });

  it('laat Toevoegen zonder vlak naast een volgende stap staan, en anders als knop', () => {
    const venster = (stap: boolean) => (
      <DetailVenster id="1" open onClose={vi.fn()} soort="Lead" titel="Zorgtoeslag" toevoegen={[{ text: 'Bijlage' }]}
        stap={stap && <AfrondKnop klaar={false} onAfronden={() => {}} onHeropenen={() => {}} />}>
        {null}
      </DetailVenster>
    );
    const { rerender } = renderWithProviders(venster(true));
    expect(knop('Bijlage toevoegen')?.getAttribute('appearance')).toBe('neutral-transparent');
    rerender(venster(false));
    expect(knop('Bijlage toevoegen')?.getAttribute('appearance')).toBe('secondary');
  });

  it('zegt dat iets er niet is, zonder knoppen', () => {
    renderWithProviders(<DetailVenster id="1" open onClose={vi.fn()} soort="Lead" onVerwijderen={() => {}}>{null}</DetailVenster>);
    expect(document.querySelector('nldd-inline-dialog')?.getAttribute('text')).toBe('Lead niet gevonden');
    expect(knop('Verwijderen')).toBeNull();
  });

  it('zet de oude keuze terug als de server weigert', async () => {
    const opties = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
    renderWithProviders(<KeuzeVeld label="Status" options={opties} value="a" onKies={() => Promise.reject(new Error('nee'))} />);
    const select = () => document.querySelector('select')!;
    await act(async () => {
      document.querySelector('nldd-dropdown')!.dispatchEvent(new Event('focusin', { bubbles: true }));
    });
    await act(async () => {
      select().value = 'b';
      document.querySelector('nldd-dropdown')!.dispatchEvent(new CustomEvent('change', { detail: { value: 'b' } }));
    });
    expect(select().value).toBe('a');
  });

  it('geeft de tekst terug als de server hem na een optimistische wijziging weigert', async () => {
    function Optimistisch() {
      const [tekst, setTekst] = useState('Oud');
      return (
        <TekstVeld label="Beschrijving" placeholder="" tekst={tekst} bezig={false}
          onOpslaan={async (nieuw) => {
            setTekst(nieuw ?? '');
            await Promise.resolve();
            // Zoals React Query: wie kijkt hoort het pas na de afwijzing.
            setTimeout(() => setTekst('Oud'));
            throw new Error('nee');
          }} />
      );
    }
    renderWithProviders(<Optimistisch />);
    await act(async () => clickNldd(knop('Bewerken')!));
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Beschrijving')!.click());
    await act(async () => {
      clickNldd(knop('Bewaar')!);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(knop('Bewaar')).not.toBeNull();
  });

  it('houdt tekst vast die niet opgeslagen kon worden', async () => {
    const opslaan = vi.fn(() => Promise.reject(new Error('nee')));
    renderWithProviders(<Venster onClose={vi.fn()} opslaan={opslaan} />);
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Beschrijving')!.click());
    await act(async () => clickNldd(knop('Bewaar')!));
    expect(opslaan).toHaveBeenCalledWith('Nieuwe tekst');
    expect(knop('Bewaar')).not.toBeNull();
  });
});

describe('velden', () => {
  it('toont zonder recht alleen de waarde', () => {
    renderWithProviders(
      <>
        <KeuzeVeld label="Status" options={[{ value: 'a', label: 'Actief' }]} value="a" onKies={vi.fn()} vast />
        <DatumVeld label="Einddatum" datum="2027-02-01" onOpslaan={vi.fn()} vast />
      </>,
    );
    expect(document.body.textContent).toContain('Actief');
    expect(document.body.textContent).toContain('1 februari 2027');
    expect(document.querySelector('select, nldd-date-field')).toBeNull();
  });

  it('slaat een datum die niet kan niet op', async () => {
    const onOpslaan = vi.fn();
    function Veld() {
      const [datum] = useState('2027-02-01');
      return <DatumVeld label="Einddatum" datum={datum} controleer={(d) => (d < '2027-01-15' ? 'Te vroeg.' : undefined)} onOpslaan={onOpslaan} />;
    }
    renderWithProviders(<Veld />);
    const veld = document.querySelector('[accessible-label="Einddatum"]')!;
    const kies = (value: string) => act(async () => { veld.dispatchEvent(new CustomEvent('change', { detail: { value } })); });
    await kies('2027-01-01');
    expect(onOpslaan).not.toHaveBeenCalled();
    await kies('2027-03-01');
    expect(onOpslaan).toHaveBeenCalledWith('2027-03-01');
  });

  it('bewaart een regel bij Enter, en niet als er niets veranderde', async () => {
    const opslaan = vi.fn(() => Promise.resolve());
    renderWithProviders(<RegelVeld label="Volgende actie" tekst="" placeholder="Nog niets afgesproken" onOpslaan={opslaan} />);
    const veld = document.querySelector('nldd-multi-line-text-field, nldd-text-field')! as HTMLElement & { value: string };
    await act(async () => veld.dispatchEvent(new Event('change', { bubbles: true })));
    expect(opslaan).not.toHaveBeenCalled();
    await act(async () => {
      veld.value = 'Terugbellen';
      veld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => veld.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(opslaan).toHaveBeenCalledWith('Terugbellen');
  });

  it('maakt van één ding om toe te voegen een knop en van meer een menu', () => {
    const een = vi.fn();
    const venster = (toevoegen: { text: string; icon: string; onSelect: () => void }[]) => (
      <DetailVenster id="1" open onClose={vi.fn()} soort="Lead" titel="Iets" toevoegen={toevoegen}>{null}</DetailVenster>
    );
    const { rerender } = renderWithProviders(venster([{ text: 'Bijlage', icon: 'paperclip', onSelect: een }]));
    clickNldd(knop('Bijlage toevoegen')!);
    expect(een).toHaveBeenCalledOnce();
    rerender(venster([{ text: 'Bijlage', icon: 'paperclip', onSelect: een }, { text: 'Update', icon: 'megaphone', onSelect: een }]));
    expect(document.querySelectorAll('nldd-button[text="Toevoegen"] nldd-menu-item')).toHaveLength(2);
  });
});

it('every window with an address is kept under "Laatst geopend"', () => {
  usePhoneNavStore.setState({ recent: {} });
  const show = (open: boolean) => (
    <DetailVenster id="1" open={open} onClose={vi.fn()} soort="Lead" titel="Zorgtoeslag" link="/leads?lead=1">{null}</DetailVenster>
  );
  const { rerender } = renderWithProviders(show(false));
  expect(usePhoneNavStore.getState().recent).toEqual({});
  rerender(show(true));
  expect(usePhoneNavStore.getState().recent.p1).toEqual([{ to: '/leads?lead=1', text: 'Zorgtoeslag', kind: 'Lead', id: '1' }]);
});
