import { useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DetailVenster } from '@/components/common/DetailVenster';
import { DatumVeld, Eigenschappen, KeuzeVeld, TekstVeld } from '@/components/common/DetailVelden';
import { MattermostLidmaatschapSection } from '@/components/mattermost/MattermostLidmaatschapSection';
import { usePermissions } from '@/hooks/usePermissions';
import { useRecent } from '@/hooks/useRecent';
import {
  useDeleteSamenwerkingsverband,
  useSamenwerkingsverband,
  useUpdateSamenwerkingsverband,
} from '@/hooks/useSamenwerkingsverbanden';
import { SAMENWERKINGSVERBAND_TYPE_OPTIONS, type SamenwerkingsverbandUpdate } from '@/types';
import { periodeFoutmelding } from '@/utils/dates';
import { SamenwerkingsverbandLeden, type LidFormulier } from './SamenwerkingsverbandLeden';

/** A samenwerkingsverband in its window, built like a lead, a task and an opdracht. */
export function SamenwerkingsverbandDetailModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data: swv, isLoading } = useSamenwerkingsverband(id);
  const { hasPermission } = usePermissions();
  const canUpdate = hasPermission('samenwerkingsverband:update');
  const update = useUpdateSamenwerkingsverband();
  const remove = useDeleteSamenwerkingsverband();
  const [deleting, setDeleting] = useState(false);
  const [lidFormulier, setLidFormulier] = useState<LidFormulier>(null);
  const [teamVoor, setTeamVoor] = useState<string | null>(null);
  const link = `/samenwerkingsverbanden/${id}`;
  useRecent(link, swv?.naam, 'Samenwerkingsverband');

  const zet = (data: SamenwerkingsverbandUpdate) => swv && update.mutateAsync({ id: swv.id, data });

  const confirmDelete = async () => {
    if (!swv) return;
    try {
      await remove.mutateAsync(swv.id);
    } catch {
      setDeleting(false); // the hook said why
      return;
    }
    setDeleting(false);
    onClose();
  };

  return (
    <>
      <DetailVenster
        id={id}
        open={!!id}
        onClose={onClose}
        soort="Samenwerkingsverband"
        titel={swv?.naam}
        laden={isLoading}
        link={link}
        onTitel={canUpdate ? (naam) => zet({ naam }) : undefined}
        onVerwijderen={hasPermission('samenwerkingsverband:delete') ? () => setDeleting(true) : undefined}
        toevoegen={canUpdate ? [
          { text: 'Lid', icon: 'person', onSelect: () => setLidFormulier('nieuw') },
          { text: 'Mattermost-team', icon: 'message-rectangle-text', onSelect: () => setTeamVoor(id) },
        ] : []}
        bewerkt={lidFormulier !== null}
        onStopBewerken={() => setLidFormulier(null)}
        aangemaakt={swv?.created_at}
        bijgewerkt={swv?.updated_at}
      >
        {swv && (
          <>
            <Eigenschappen>
              <KeuzeVeld
                label="Type"
                options={SAMENWERKINGSVERBAND_TYPE_OPTIONS}
                value={swv.type}
                vast={!canUpdate}
                onKies={(type) => zet({ type })}
              />
              {(canUpdate || swv.start_datum) && (
                <DatumVeld
                  label="Startdatum"
                  datum={swv.start_datum}
                  vast={!canUpdate}
                  controleer={(start) => periodeFoutmelding(start, swv.eind_datum)}
                  onOpslaan={(start_datum) => zet({ start_datum })}
                />
              )}
              {(canUpdate || swv.eind_datum) && (
                <DatumVeld
                  label="Einddatum"
                  datum={swv.eind_datum}
                  vast={!canUpdate}
                  controleer={(eind) => periodeFoutmelding(swv.start_datum, eind)}
                  onOpslaan={(eind_datum) => zet({ eind_datum })}
                />
              )}
            </Eigenschappen>

            <TekstVeld
              label="Beschrijving"
              placeholder="Waar werken deze mensen samen aan?"
              tekst={swv.beschrijving ?? ''}
              bezig={update.isPending}
              vast={!canUpdate}
              onOpslaan={(beschrijving) => update.mutateAsync({ id: swv.id, data: { beschrijving } })}
            />

            <SamenwerkingsverbandLeden
              swvId={swv.id}
              leden={swv.leden}
              canUpdate={canUpdate}
              formulier={lidFormulier}
              onFormulier={setLidFormulier}
            />

            <MattermostLidmaatschapSection scope="samenwerkingsverband" scopeId={swv.id} kanBeheren={canUpdate} koppelen={teamVoor === swv.id} onKlaar={() => setTeamVoor(null)} />
          </>
        )}
      </DetailVenster>

      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={confirmDelete}
        title="Samenwerkingsverband verwijderen"
        confirmLabel="Verwijder samenwerkingsverband"
        cancelLabel="Behoud samenwerkingsverband"
        variant="danger"
        loading={remove.isPending}
      >
        <nldd-rich-text>
          <p>
            Weet je zeker dat je <strong>{swv?.naam}</strong> wilt verwijderen? Alle lidmaatschappen gaan mee.
          </p>
        </nldd-rich-text>
      </ConfirmDialog>
    </>
  );
}
