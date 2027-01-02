import { describe, expect, it } from 'vitest';

import { renderWithProviders, uitklapRij } from '@/test/utils';
import { InstellingenBlok, InstellingenGroep } from './InstellingenBlok';

describe('InstellingenGroep', () => {
  it('zet de blokken als rijen in één kaart, ook die uit een fragment', () => {
    renderWithProviders(
      <InstellingenGroep titel="Leads">
        <InstellingenBlok icon="columns-3" titel="Fases">a</InstellingenBlok>
        {false}
        <>
          <InstellingenBlok icon="columns-3" titel="Scores">b</InstellingenBlok>
          <InstellingenBlok icon="columns-3" titel="Aanpak">c</InstellingenBlok>
        </>
      </InstellingenGroep>,
    );
    expect(document.querySelectorAll('nldd-card')).toHaveLength(1);
    // Alles dicht: alleen de lijnen tussen de drie blokken.
    expect(document.querySelectorAll('nldd-card > nldd-divider')).toHaveLength(2);
    expect(uitklapRij('Scores')).toBeTruthy();
  });

  it('een los blok houdt zijn eigen kaart', () => {
    renderWithProviders(<InstellingenBlok icon="columns-3" titel="Fases">a</InstellingenBlok>);
    expect(document.querySelectorAll('nldd-card')).toHaveLength(1);
  });
});
