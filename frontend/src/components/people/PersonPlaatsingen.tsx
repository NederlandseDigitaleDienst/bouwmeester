import { useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DetailSection } from '@/components/common/DetailSection';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { ActionMenu, type MenuAction } from '@/components/nldd/ActionMenu';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddActionText } from '@/components/nldd/NlddLink';
import { usePersonOrganisaties, useRemovePersonOrganisatie, useUpdatePersonOrganisatie } from '@/hooks/usePeople';
import type { Person, PersonOrganisatie } from '@/types';
import { todayISO } from '@/utils/dates';
import { dienstverbandTekst, plaatsingPeriode } from '@/utils/dienstverband';
import { PlaatsingModal } from './PlaatsingModal';

interface PersonPlaatsingenProps {
  person: Pick<Person, 'id' | 'naam'>;
  /** The viewer may place this person somewhere. */
  canPlace: boolean;
  /** Close what this stands in and go to another page. */
  onGoTo: (path: string) => void;
}

/** Where someone works, how and how long: "Team A, op opdracht vanuit ODI". */
export function PersonPlaatsingen({ person, canPlace, onGoTo }: PersonPlaatsingenProps) {
  const { data: plaatsingen = [], isLoading, isLoadingError, refetch } = usePersonOrganisaties(person.id);
  const [form, setForm] = useState<PersonOrganisatie | 'nieuw' | null>(null);
  const [vraag, setVraag] = useState<{ soort: 'eind' | 'weg'; plaatsing: PersonOrganisatie } | null>(null);
  const end = useUpdatePersonOrganisatie();
  const remove = useRemovePersonOrganisatie();

  if (isLoading) return <LoadingSpinner size="sm" padding="4" />;
  if (isLoadingError) return <LoadError what="De teams" onRetry={refetch} />;
  if (plaatsingen.length === 0 && !canPlace) return null;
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
      <DetailSection
        title="Teams"
        action={
          canPlace && (
            <NlddButton text="Toevoegen" startIcon="plus" variant="neutral-transparent" size="sm" onClick={() => setForm('nieuw')} />
          )
        }
      >
        {plaatsingen.length > 0 ? (
          <nldd-list appearance="simple" accessible-label={`Teams van ${person.naam}`}>
            {plaatsingen.map((p) => (
              <nldd-list-item key={p.id} size="sm">
                <nldd-text-cell
                  supporting-text={[
                    p.functietitel,
                    dienstverbandTekst(p.dienstverband, p.werkgever_naam),
                    plaatsingPeriode(p.start_datum, p.eind_datum),
                  ].filter(Boolean).join(' · ')}
                >
                  <nldd-text><p><NlddActionText
                    text={p.organisatie_eenheid_naam}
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
        ) : (
          <nldd-text size="sm" color="secondary"><p>Nog in geen team.</p></nldd-text>
        )}
      </DetailSection>

      <PlaatsingModal
        open={!!form}
        onClose={() => setForm(null)}
        person={person}
        plaatsing={form === 'nieuw' ? null : form}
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
        {`Dan is niet meer te zien dat ${person.naam} bij ${vraag?.plaatsing.organisatie_eenheid_naam ?? 'dit team'} werkte. Is iemand weg, kies dan Beëindigen.`}
      </ConfirmDialog>
    </>
  );
}
