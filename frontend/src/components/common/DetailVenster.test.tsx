import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';

import { clickNldd, renderWithProviders } from '@/test/utils';
import { AfrondKnop, DetailVenster } from './DetailVenster';
import { DatumVeld, KeuzeVeld, TekstVeld } from './DetailVelden';

vi.mock('@/components/common/RichTextFormField', () => ({
  RichTextFormField: ({ label, onChange }: { label: string; onChange: (t: string) => void }) => (
    <button onClick={() => onChange('Nieuwe tekst')}>{label}</button>
  ),
}));
vi.mock('@/contexts/PersonDetailContext', () => ({ usePersonDetail: () => ({ openPersonDetail: vi.fn() }) }));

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
  it('zet de volgende stap voor Bewerken, en Verwijderen achteraan', () => {
    renderWithProviders(<Venster onClose={vi.fn()} />);
    const teksten = [...document.querySelectorAll('nldd-button, nldd-icon-button')].map(
      (b) => b.getAttribute('text') ?? b.getAttribute('accessible-label'),
    );
    expect(teksten.filter((t) => ['Afronden', 'Bewerken', 'Verwijderen'].includes(t!))).toEqual(['Afronden', 'Bewerken', 'Verwijderen']);
  });

  it('zegt dat iets er niet is, zonder knoppen', () => {
    renderWithProviders(<DetailVenster id="1" open onClose={vi.fn()} soort="Lead" onVerwijderen={() => {}}>{null}</DetailVenster>);
    expect(document.querySelector('nldd-inline-dialog')?.getAttribute('text')).toBe('Lead niet gevonden');
    expect(knop('Verwijderen')).toBeNull();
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
});
