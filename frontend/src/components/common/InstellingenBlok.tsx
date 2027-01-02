import { Children, Fragment, createContext, isValidElement, useContext, useState, type ReactNode } from 'react';

import { NlddListItemButton } from '@/components/nldd/NlddLink';

interface Props {
  icon: string;
  titel: string;
  /** Een korte stand van zaken onder de titel, ook als het blok dicht is. */
  samenvatting?: string;
  /** Waar het voor is: staat open bovenaan. */
  uitleg?: ReactNode;
  defaultOpen?: boolean;
  /** Er klopt binnen iets niet: het blok gaat open, zodat je het ziet. */
  fout?: boolean;
  children: ReactNode;
}

/** In een groep staat een blok als rij in de kaart van de groep, zonder kaart van zichzelf. */
const InGroep = createContext(false);

/** De blokken zelf, ook als er een fragment omheen staat. */
function blokken(node: ReactNode): ReactNode[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment ? blokken(child.props.children) : [child],
  );
}

/**
 * Onderdelen die bij elkaar horen: één kop met één kaart, en daarin elk
 * onderdeel als rij. Losse kaarten onder elkaar wegen allemaal even zwaar,
 * en dan zie je niet meer wat bij wat hoort.
 */
export function InstellingenGroep({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <nldd-container gap="8">
      <nldd-title size="display-5" heading-level={2} text={titel} />
      <nldd-card>
        <InGroep.Provider value>
          {blokken(children).map((blok, i) => (
            <Fragment key={isValidElement(blok) ? blok.key : i}>
              {i > 0 && <nldd-divider />}
              {blok}
            </Fragment>
          ))}
        </InGroep.Provider>
      </nldd-card>
    </nldd-container>
  );
}

/**
 * Eén onderdeel met instellingen, in te klappen: overal waar je iets één keer
 * instelt (Instellingen, een initiatief, Signalen). Dicht zie je alleen de titel en
 * de stand van zaken, zodat het scherm een overzicht blijft en je per onderdeel
 * openklapt wat je nodig hebt.
 *
 * De kop is een lijstrij die een knop is: het designsysteem regelt dan zelf
 * het toetsenbord, `aria-expanded` en het draaien van het pijltje.
 */
export function InstellingenBlok({ icon, titel, samenvatting, uitleg, defaultOpen = false, fout = false, children }: Props) {
  const inGroep = useContext(InGroep);
  const [open, setOpen] = useState(defaultOpen);
  const [hadFout, setHadFout] = useState(fout);
  if (hadFout !== fout) {
    setHadFout(fout);
    if (fout) setOpen(true);
  }

  const inhoud = (
    <>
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
          <nldd-container padding="16" gap="16">
            {uitleg && <nldd-text size="sm" color="secondary"><p>{uitleg}</p></nldd-text>}
            <InGroep.Provider value={false}>{children}</InGroep.Provider>
          </nldd-container>
        </>
      )}
    </>
  );
  return inGroep ? inhoud : <nldd-card>{inhoud}</nldd-card>;
}
