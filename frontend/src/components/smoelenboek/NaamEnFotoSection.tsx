import { InstellingenBlok } from '@/components/common/InstellingenBlok';
import { useCallback, useRef, useState } from 'react';
import { errorDetail } from '@/api/client';
import { fotoUrl } from '@/api/smoelenboek';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { LoadError } from '@/components/common/LoadError';
import { FileUpload } from '@/components/common/FileUpload';
import { NlddButton } from '@/components/nldd/NlddButton';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import {
  useDeleteFoto,
  useMijnSmoelenboek,
  usePrivacykeuze,
  useToestemming,
  useUploadFoto,
} from '@/hooks/useSmoelenboek';
import { useFormCheck } from '@/hooks/useFormCheck';

function Vinkje({
  label,
  checked,
  disabled,
  fout,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  fout?: string;
  onChange: (v: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(
    ref,
    'change',
    useCallback(
      (e: Event) => onChange(Boolean((e as CustomEvent<{ checked?: boolean }>).detail?.checked)),
      [onChange],
    ),
  );
  return (
    <nldd-container gap="4">
      <nldd-checkbox-field ref={ref} label={label} checked={orUndef(checked)} disabled={orUndef(disabled)} invalid={orUndef(!!fout)} />
      {fout && <nldd-text size="sm" color="critical" role="alert"><p>{fout}</p></nldd-text>}
    </nldd-container>
  );
}

/**
 * The person's own choices: their name on org plates, and a photo for the
 * smoelenboek. Used in the onboarding step and on the settings page.
 *
 * The photo is only sent together with consent to the exact text shown,
 * which names who will see it.
 *
 * With `onKlaar` it is a step that ends with "Doorgaan". `frame={false}` is for
 * in a window, which is the frame and has the title.
 */
export function NaamEnFotoSection({ onKlaar, frame = !onKlaar }: { onKlaar?: () => void; frame?: boolean }) {
  const { currentPerson, currentPersonId } = useCurrentPerson();
  const { data: mijn, isLoadingError, refetch } = useMijnSmoelenboek();
  const keuze = usePrivacykeuze();
  const upload = useUploadFoto();
  const verwijder = useDeleteFoto();
  const vernieuw = useToestemming();
  const [bestand, setBestand] = useState<File | null>(null);
  const [toestemming, setToestemming] = useState(false);
  const [fout, setFout] = useState('');
  const { errors, check } = useFormCheck({ toestemming: !toestemming && 'Zonder je toestemming plaatsen we geen foto.' });

  if (isLoadingError) return <LoadError what="Je naam en foto" onRetry={refetch} />;
  if (!mijn) return <nldd-activity-indicator size="20" show-text text="Laden..." />;

  // The circle grew after the consent: the new people do not see the photo yet.
  const verouderd = mijn.heeft_foto && !mijn.toestemming_actueel;
  const inKring = mijn.kringen.length > 0;
  const personId = currentPersonId ?? '';

  const plaats = async () => {
    if (!bestand || !check()) return;
    setFout('');
    try {
      await upload.mutateAsync({ file: bestand, versie: mijn.toestemmingsversie });
      setBestand(null);
      setToestemming(false);
    } catch (e) {
      setFout(errorDetail(e) || 'De foto kon niet worden opgeslagen.');
    }
  };

  const geefToestemming = async () => {
    if (!check()) return;
    setFout('');
    try {
      await vernieuw.mutateAsync(mijn.toestemmingsversie);
      setToestemming(false);
    } catch (e) {
      setToestemming(false);
      setFout(errorDetail(e) || 'Je toestemming kon niet worden opgeslagen.');
    }
  };

  const klaar = async () => {
    // Saving the current choice records that the person has seen this.
    setFout('');
    try {
      await keuze.mutateAsync(mijn.alleen_rol_tonen);
    } catch (e) {
      setFout(errorDetail(e) || 'Je keuze kon niet worden opgeslagen.');
      return;
    }
    onKlaar?.();
  };

  const inhoud = (
    <nldd-container gap="16">
      <nldd-container gap="8">
        <nldd-text size="sm">
          <p>Op de orgplaat staan je naam en je rol. Je kunt daar ook alleen je rol laten zien.</p>
        </nldd-text>
        <Vinkje
          label="Op de orgplaat alleen mijn rol tonen"
          checked={mijn.alleen_rol_tonen}
          disabled={keuze.isPending}
          onChange={(v) => {
            setFout('');
            keuze.mutate(v, {
              onError: (e) => setFout(errorDetail(e) || 'Je keuze kon niet worden opgeslagen.'),
            });
          }}
        />
      </nldd-container>

      {inKring ? (
        <nldd-container gap="12">
          <nldd-container layout="row" gap="16" vertical-alignment="center">
            <nldd-avatar
              size="80"
              name={currentPerson?.naam ?? ''}
              decorative
              {...(mijn.heeft_foto && mijn.foto_versie && personId
                ? { src: fotoUrl(personId, mijn.foto_versie) }
                : {})}
            />
            <nldd-text size="sm" color="secondary">
              <p>
                {mijn.heeft_foto
                  ? 'Dit is je foto in het smoelenboek.'
                  : 'Een foto is niet verplicht. Zonder foto tonen we je initialen.'}
              </p>
            </nldd-text>
          </nldd-container>

          {verouderd && (
            <nldd-container gap="8">
              <nldd-banner
                variant="warning"
                size="sm"
                text="Er zijn mensen bij je smoelenboek gekomen. Zij zien je foto pas als je opnieuw toestemming geeft."
              />
              {!bestand && (
                <>
                  <Vinkje label={mijn.toestemmingstekst} checked={toestemming} onChange={setToestemming} fout={errors.toestemming} />
                  <nldd-container layout="row" gap="8">
                    <NlddButton
                      text="Toestemming geven"
                      variant="primary"
                      size="sm"
                      disabled={vernieuw.isPending}
                      loading={vernieuw.isPending}
                      onClick={geefToestemming}
                    />
                  </nldd-container>
                </>
              )}
            </nldd-container>
          )}

          {/* A new field once the photo is placed, so the file no longer stands in it. */}
          <FileUpload
            key={mijn.foto_versie ?? 'leeg'}
            accept=".jpg,.jpeg,.png,.webp"
            label="Kies een foto (JPEG, PNG of WebP, tot 5 MB)"
            onFileSelect={setBestand}
            onClear={() => setBestand(null)}
            disabled={upload.isPending}
          />
          {bestand && (
            <nldd-container gap="8">
              <Vinkje label={mijn.toestemmingstekst} checked={toestemming} onChange={setToestemming} fout={errors.toestemming} />
              <nldd-container layout="row" gap="8">
                <NlddButton
                  text="Foto plaatsen"
                  variant="primary"
                  size="sm"
                  disabled={upload.isPending}
                  loading={upload.isPending}
                  onClick={plaats}
                />
              </nldd-container>
            </nldd-container>
          )}
          {mijn.heeft_foto && (
            <nldd-container layout="row">
              <NlddButton
                text="Foto verwijderen"
                variant="critical-transparent"
                size="sm"
                startIcon="trash"
                loading={verwijder.isPending}
                disabled={verwijder.isPending}
                onClick={() => {
                  setFout('');
                  verwijder.mutate(undefined, {
                    onError: (e) => setFout(errorDetail(e) || 'De foto kon niet worden verwijderd.'),
                  });
                }}
              />
            </nldd-container>
          )}
        </nldd-container>
      ) : (
        <nldd-text size="sm" color="secondary">
          <p>Een foto voor het smoelenboek kan zodra je in een team met een smoelenboek zit.</p>
        </nldd-text>
      )}

      {fout && <nldd-banner variant="critical" size="sm" text={fout} />}

      {/* with outdated consent the step is not done; the wizard offers "Later" */}
      {onKlaar && !(inKring && verouderd) && (
        <nldd-container layout="row">
          <NlddButton
            text={bestand ? 'Doorgaan zonder deze foto' : 'Doorgaan'}
            variant={bestand ? 'neutral-transparent' : 'primary'}
            disabled={upload.isPending}
            loading={keuze.isPending}
            onClick={klaar}
          />
        </nldd-container>
      )}
    </nldd-container>
  );

  if (!frame) return inhoud;
  return (
    <InstellingenBlok
      icon="person"
      titel="Naam en foto"
      samenvatting={[
        mijn.alleen_rol_tonen ? 'alleen je rol op de orgplaat' : 'je naam op de orgplaat',
        inKring && (mijn.heeft_foto ? 'foto in het smoelenboek' : 'nog geen foto'),
      ].filter(Boolean).join(' · ')}
      fout={verouderd}
    >
      {inhoud}
    </InstellingenBlok>
  );
}
