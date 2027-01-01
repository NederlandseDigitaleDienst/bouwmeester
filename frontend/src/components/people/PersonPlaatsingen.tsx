import { useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ActionMenu } from '@/components/nldd/ActionMenu';
import { NlddButton } from '@/components/nldd/NlddButton';
import { ClickBoundary } from '@/components/nldd/ClickBoundary';
import { usePersonOrganisaties, useRemovePersonOrganisatie, useUpdatePersonOrganisatie } from '@/hooks/usePeople';
import type { Person, PersonOrganisatie } from '@/types';
import { todayISO } from '@/utils/dates';
import { dienstverbandTekst, plaatsingPeriode } from '@/utils/dienstverband';
import { PlaatsingModal } from './PlaatsingModal';

interface PersonPlaatsingenProps {
  person: Pick<Person, 'id' | 'naam'>;
  /** Also offer to add, change, end and delete. */
  bewerken?: boolean;
}

/** Where someone works, how and how long: "RegelRecht, op opdracht vanuit ODI". */
export function PersonPlaatsingen({ person, bewerken }: PersonPlaatsingenProps) {
  const { data: plaatsingen = [] } = usePersonOrganisaties(person.id);
  const [form, setForm] = useState<PersonOrganisatie | 'nieuw' | null>(null);
  const [vraag, setVraag] = useState<{ soort: 'eind' | 'weg'; plaatsing: PersonOrganisatie } | null>(null);
  const end = useUpdatePersonOrganisatie();
  const remove = useRemovePersonOrganisatie();

  if (plaatsingen.length === 0 && !bewerken) return null;
  const sluitVraag = { onSettled: () => setVraag(null) };

  return (
    <ClickBoundary gap="4">
      <nldd-text size="xs" color="secondary" weight="medium"><p>Teams</p></nldd-text>
      {plaatsingen.length > 0 && (
        <nldd-list appearance="simple" accessible-label={`Teams van ${person.naam}`}>
          {plaatsingen.map((p) => (
            <nldd-list-item key={p.id} size="sm">
              <nldd-text-cell
                text={p.organisatie_eenheid_naam}
                supporting-text={[
                  p.functietitel,
                  dienstverbandTekst(p.dienstverband, p.werkgever_naam),
                  plaatsingPeriode(p.start_datum, p.eind_datum),
                ].filter(Boolean).join(' · ')}
              />
              {bewerken && (
                <nldd-cell width="fit-content">
                  <ActionMenu
                    accessibleLabel={`Acties voor ${p.organisatie_eenheid_naam}`}
                    actions={[
                      { text: 'Bewerken', icon: 'pencil', onSelect: () => setForm(p) },
                      ...(p.start_datum <= todayISO()
                        ? [{ text: 'Beëindigen', icon: 'check-mark-circle', onSelect: () => setVraag({ soort: 'eind' as const, plaatsing: p }) }]
                        : []),
                      { text: 'Verwijderen', icon: 'trash', destructive: true, onSelect: () => setVraag({ soort: 'weg', plaatsing: p }) },
                    ]}
                  />
                </nldd-cell>
              )}
            </nldd-list-item>
          ))}
        </nldd-list>
      )}
      {bewerken && (
        <nldd-container layout="row">
          <NlddButton text="Team toevoegen" startIcon="plus" variant="neutral-transparent" size="sm" onClick={() => setForm('nieuw')} />
        </nldd-container>
      )}

      {bewerken && (
        <>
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
      )}
    </ClickBoundary>
  );
}
