import { useRef, useState, type RefObject } from 'react';

import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useNlddEvent } from '@/components/nldd/events';
import { kort } from '@/utils/tekst';
import { ConfirmDialog } from './ConfirmDialog';
import { DetailSection } from './DetailSection';
import { ImageLightbox } from './ImageLightbox';

export interface Bijlage {
  id: string;
  naam: string | null;
  /** In bytes. */
  grootte?: number | null;
  /** Waar het bestand te downloaden is; leeg als het er niet meer is. */
  downloadUrl?: string;
  /** Een link in plaats van een bestand. */
  link?: string | null;
  afbeelding?: boolean;
  viaMattermost?: boolean;
  magWeg?: boolean;
}

interface BijlagenProps {
  bijlagen: Bijlage[];
  onVerwijder: (id: string) => Promise<unknown>;
}

/**
 * De bijlagen in een detailvenster: openen en na een bevestiging verwijderen.
 * Zonder bijlagen staat er niets; erbij zetten gaat via Toevoegen in de voet
 * (`BestandKiezer`).
 */
export function Bijlagen({ bijlagen, onVerwijder }: BijlagenProps) {
  const [weg, setWeg] = useState<Bijlage | null>(null);
  const [bezig, setBezig] = useState(false);
  const [groot, setGroot] = useState<{ src: string; alt: string } | null>(null);

  const verwijder = async () => {
    if (!weg || bezig) return;
    setBezig(true);
    try {
      await onVerwijder(weg.id);
      setWeg(null);
    } catch {
      // toast is al getoond
    } finally {
      setBezig(false);
    }
  };

  if (bijlagen.length === 0) return null;

  return (
    <DetailSection title="Bijlagen" count={bijlagen.length}>
      <nldd-list appearance="simple" dividers="never" accessible-label="Bijlagen">
        {bijlagen.map((b) => (
          <BijlageRij key={b.id} bijlage={b} onVerwijder={() => setWeg(b)} onVergroot={(src, alt) => setGroot({ src, alt })} />
        ))}
      </nldd-list>
      {/* Alleen te openen vanuit het open venster, dus hij komt daar bovenop. */}
      {groot && <ImageLightbox src={groot.src} alt={groot.alt} onClose={() => setGroot(null)} />}
      <ConfirmDialog
        open={!!weg}
        onClose={() => setWeg(null)}
        onConfirm={() => void verwijder()}
        title="Bijlage verwijderen"
        confirmLabel="Verwijder bijlage"
        cancelLabel="Behoud bijlage"
        variant="danger"
        loading={bezig}
      >
        {`"${weg?.naam ?? weg?.link ?? 'Deze bijlage'}" wordt definitief verwijderd.`}
      </ConfirmDialog>
    </DetailSection>
  );
}

function BijlageRij({ bijlage: b, onVerwijder, onVergroot }: {
  bijlage: Bijlage;
  onVerwijder: () => void;
  onVergroot: (src: string, alt: string) => void;
}) {
  const naam = b.naam ?? '(naamloos)';
  return (
    <nldd-list-item>
      <nldd-cell width="full">
        <nldd-container width="full" gap="8" padding-inline="4">
          <nldd-container layout="row" gap="8" vertical-alignment="center">
            <nldd-icon icon={b.link ? 'external-link' : 'paperclip'} size="16" aria-hidden="true" />
            <nldd-container grow width="0" {...(b.link ? { title: b.link } : {})}>
              <nldd-text size="sm">
                <p>{b.link ? <nldd-link href={b.link} target="_blank" text={kort(b.naam ?? b.link, 80)} /> : naam}</p>
              </nldd-text>
            </nldd-container>
            {b.viaMattermost && <nldd-tag text="via Mattermost" color="neutral" size="sm" />}
            {b.link ? null : b.downloadUrl ? (
              <>
                <nldd-text size="xs" color="secondary"><p>{Math.round((b.grootte ?? 0) / 1024)} KB</p></nldd-text>
                <NlddIconButton
                  icon="download"
                  accessibleLabel={`${naam} downloaden`}
                  variant="neutral-transparent"
                  size="sm"
                  onClick={() => window.open(b.downloadUrl, '_blank')}
                />
              </>
            ) : (
              <nldd-text size="xs" color="critical"><p>Bestand niet beschikbaar</p></nldd-text>
            )}
            {b.magWeg !== false && (
              <NlddIconButton
                icon="trash"
                accessibleLabel={`${naam} verwijderen`}
                variant="neutral-transparent"
                size="sm"
                onClick={onVerwijder}
              />
            )}
          </nldd-container>
          {b.afbeelding && b.downloadUrl && (
            <VergrootKnop src={b.downloadUrl} naam={naam} onClick={() => onVergroot(b.downloadUrl!, naam)} />
          )}
        </nldd-container>
      </nldd-cell>
    </nldd-list-item>
  );
}

/** Een afbeelding als bijlage: klik en hij opent groot. */
function VergrootKnop({ src, naam, onClick }: { src: string; naam: string; onClick: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onClick);
  return (
    <nldd-container width="256px">
      <nldd-card ref={ref} button accessible-label={`${naam} vergroten`}>
        {/* Een vaste 4:3-doos: nldd-image heeft geen maximale hoogte, en een
            staande scan zou anders het hele paneel vullen. */}
        <nldd-image src={src} alt="" width="full" aspect-ratio="4/3" object-fit="contain" shape="rectangle" />
      </nldd-card>
    </nldd-container>
  );
}

/** De bestandskiezer van het toestel; `ref.current?.click()` opent hem. */
export function BestandKiezer({ ref, onKies }: { ref: RefObject<HTMLInputElement | null>; onKies: (files: File[]) => void }) {
  return (
    <input
      type="file"
      multiple
      hidden
      ref={ref}
      onChange={(e) => {
        if (e.target.files?.length) onKies(Array.from(e.target.files));
        e.target.value = '';
      }}
    />
  );
}
