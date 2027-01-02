import { useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DetailSection } from '@/components/common/DetailSection';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { ActionMenu, type MenuAction } from '@/components/nldd/ActionMenu';
import { NlddActionText } from '@/components/nldd/NlddLink';
import { usePersonOrganisaties, useRemovePersonOrganisatie, useUpdatePersonOrganisatie } from '@/hooks/usePeople';
import { functieVan, type Person, type PersonOrganisatie } from '@/types';
import { periodeTekst, todayISO } from '@/utils/dates';
import { dienstverbandTekst, werktHierTekst } from '@/utils/dienstverband';
import { eenheidNaam } from '@/utils/eenheid';
import { WerkgeverTag } from './WerkgeverTag';
import { PlaatsingModal } from './PlaatsingModal';

interface PersonPlaatsingenProps {
  person: Pick<Person, 'id' | 'naam' | 'is_agent'>;
  /** The form for a new place is open: the window adds one from its footer. */
  placing: boolean;
  onPlaced: () => void;
  /** Close what this stands in and go to another page. */
  onGoTo: (path: string) => void;
}

/** Where someone works and who employs them: two questions, so two headings. */
export function PersonPlaatsingen({ person, placing, onPlaced, onGoTo }: PersonPlaatsingenProps) {
  const { data: plaatsingen = [], isLoading, isLoadingError, refetch } = usePersonOrganisaties(person.id);
  const [form, setForm] = useState<PersonOrganisatie | null>(null);
  const [vraag, setVraag] = useState<{ soort: 'eind' | 'weg'; plaatsing: PersonOrganisatie } | null>(null);
  const end = useUpdatePersonOrganisatie();
  const remove = useRemovePersonOrganisatie();

  if (isLoading) return <LoadingSpinner size="sm" padding="4" />;
  if (isLoadingError) return <LoadError what="De plaatsingen" onRetry={refetch} />;
  const werkgevers = [...new Map(plaatsingen.flatMap((p) => (p.in_dienst_bij ? [[p.in_dienst_bij.id, p.in_dienst_bij] as const] : []))).values()];
  // With more than one each place says itself whose it is.
  const meer = werkgevers.length > 1;
  // Only said to who can do something about it.
  const onbekend = plaatsingen.find((p) => !p.in_dienst_bij && p.can_change);
  const sluitVraag = { onSettled: () => setVraag(null) };
  const acties = (p: PersonOrganisatie): MenuAction[] => [
    ...(p.can_change ? [{ text: 'Bewerken', icon: 'pencil', onSelect: () => setForm(p) }] : []),
    ...(p.can_end && p.start_datum <= todayISO()
      ? [{ text: 'Beëindigen', icon: 'check-mark-circle', onSelect: () => setVraag({ soort: 'eind', plaatsing: p }) }]
      : []),
    ...(p.can_end
      ? [{ text: 'Verwijderen', icon: 'trash', destructive: true, onSelect: () => setVraag({ soort: 'weg', plaatsing: p }) }]
      : []),
  ];

  return (
    <>
      {plaatsingen.length > 0 && (
        <DetailSection title="Werkt bij">
          <nldd-list appearance="simple" accessible-label={`Waar ${person.naam} werkt`}>
            {plaatsingen.map((p) => (
              <nldd-list-item key={p.id} size="sm">
                <nldd-text-cell
                  supporting-text={[
                    functieVan({ functietitel: p.functietitel }),
                    person.is_agent ? null : meer ? dienstverbandTekst(p.dienstverband, p.in_dienst_bij?.kort) : werktHierTekst(p.dienstverband, p.in_dienst_bij),
                    periodeTekst(p.start_datum, p.eind_datum),
                  ].filter(Boolean).join(' · ')}
                >
                  <nldd-text><p><NlddActionText
                    text={eenheidNaam(p.organisatie_eenheid_naam, p.onderdeel_van)}
                    onClick={() => onGoTo(`/organisatie?eenheid=${p.organisatie_eenheid_id}`)}
                  /></p></nldd-text>
                </nldd-text-cell>
                {acties(p).length > 0 && (
                  <nldd-cell width="fit-content">
                    <ActionMenu accessibleLabel={`Acties voor ${p.organisatie_eenheid_naam}`} actions={acties(p)} />
                  </nldd-cell>
                )}
              </nldd-list-item>
            ))}
          </nldd-list>
        </DetailSection>
      )}

      {!person.is_agent && (werkgevers.length > 0 || onbekend) && (
        <DetailSection title="In dienst bij">
          <nldd-list appearance="simple" accessible-label={`Bij wie ${person.naam} in dienst is`}>
            {werkgevers.map((w) => (
              <nldd-list-item key={w.id} size="sm">
                <nldd-text-cell min-width="80px">
                  <nldd-text><p><NlddActionText text={w.naam} onClick={() => onGoTo(`/organisatie?eenheid=${w.id}`)} /></p></nldd-text>
                </nldd-text-cell>
                {/* The short name and the color it has in every list, also when that is gray. */}
                <nldd-cell><WerkgeverTag werkgever={w} /></nldd-cell>
              </nldd-list-item>
            ))}
            {onbekend && (
              <nldd-list-item size="sm">
                <nldd-text-cell min-width="80px" text={werkgevers.length > 0 ? `Nog niet ingevuld bij ${onbekend.organisatie_eenheid_naam}` : 'Nog niet ingevuld'} color="secondary" />
                <nldd-cell width="fit-content"><nldd-text><p><NlddActionText text="Vul in" onClick={() => setForm(onbekend)} /></p></nldd-text></nldd-cell>
              </nldd-list-item>
            )}
          </nldd-list>
        </DetailSection>
      )}

      <PlaatsingModal
        open={placing || !!form}
        onClose={() => {
          setForm(null);
          onPlaced();
        }}
        person={person}
        plaatsing={form}
      />
      <ConfirmDialog
        open={vraag?.soort === 'eind'}
        onClose={() => setVraag(null)}
        title={`${person.naam} vandaag laten stoppen bij ${vraag?.plaatsing.organisatie_eenheid_naam ?? ''}?`}
        cancelLabel="Annuleer"
        confirmLabel="Beëindig"
        loading={end.isPending}
        onConfirm={() => {
          if (!vraag) return;
          end.mutate({ personId: person.id, placementId: vraag.plaatsing.id, data: { eind_datum: todayISO() } }, sluitVraag);
        }}
      >
        De plaatsing blijft bewaard. Voor een andere laatste dag kies je Bewerken.
      </ConfirmDialog>
      <ConfirmDialog
        open={vraag?.soort === 'weg'}
        onClose={() => setVraag(null)}
        title="Plaatsing verwijderen?"
        variant="danger"
        cancelLabel="Behoud plaatsing"
        confirmLabel="Verwijder plaatsing"
        loading={remove.isPending}
        onConfirm={() => {
          if (!vraag) return;
          remove.mutate({ personId: person.id, placementId: vraag.plaatsing.id }, sluitVraag);
        }}
      >
        {`Dan is niet meer te zien dat ${person.naam} bij ${vraag?.plaatsing.organisatie_eenheid_naam ?? 'deze eenheid'} werkte. Is iemand weg, kies dan Beëindigen.`}
      </ConfirmDialog>
    </>
  );
}
