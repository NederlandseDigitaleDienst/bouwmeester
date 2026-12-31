import { useState, type ReactNode } from 'react';

import { NlddListItemButton } from '@/components/nldd/NlddLink';

interface Props {
  icon: string;
  titel: string;
  /** Een korte stand van zaken onder de titel, ook als het blok dicht is. */
  samenvatting?: string;
  defaultOpen?: boolean;
  /** Er klopt binnen iets niet: het blok gaat open, zodat je het ziet. */
  fout?: boolean;
  children: ReactNode;
}

/**
 * Eén onderdeel van een initiatieftab, in te klappen (de instellingen, de
 * tab Mensen en de kaartjes van RegelRitme). Dicht zie je alleen de titel en
 * de stand van zaken, zodat de tab een overzicht blijft en je per onderdeel
 * openklapt wat je nodig hebt.
 *
 * De kop is een lijstrij die een knop is: het designsysteem regelt dan zelf
 * het toetsenbord, `aria-expanded` en het draaien van het pijltje.
 */
export function InstellingenBlok({ icon, titel, samenvatting, defaultOpen = false, fout = false, children }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const [hadFout, setHadFout] = useState(fout);
  if (hadFout !== fout) {
    setHadFout(fout);
    if (fout) setOpen(true);
  }

  return (
    <nldd-card>
      <nldd-container padding-inline="8" padding-block="4">
        <nldd-list dividers="never" accessible-label={titel}>
          <NlddListItemButton expanded={open} onClick={() => setOpen((v) => !v)}>
            <nldd-icon-cell icon="chevron-right" size="16" disclosure />
            <nldd-spacer-cell size="8" />
            <nldd-icon-cell icon={icon} size="20" />
            <nldd-spacer-cell size="8" />
            <nldd-title-cell
              text={titel}
              size="display-6"
              heading-level={3}
              {...(samenvatting ? { 'supporting-text': samenvatting } : {})}
            />
          </NlddListItemButton>
        </nldd-list>
      </nldd-container>
      {open && (
        <>
          <nldd-divider />
          <nldd-container padding="16">{children}</nldd-container>
        </>
      )}
    </nldd-card>
  );
}
