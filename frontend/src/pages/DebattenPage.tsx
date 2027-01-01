import { useCallback, useMemo, useState } from 'react';
import {
  useAankomendeDebatten,
  useGevolgdeDebatten,
  useHervatDebat,
  useStartDebat,
  useStopDebat,
} from '@/hooks/useDebatten';
import { useToast } from '@/contexts/ToastContext';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import type { MenuAction } from '@/components/nldd/ActionMenu';
import { PageToolbar } from '@/components/common/PageToolbar';
import { LijstRij } from '@/components/common/LijstRij';
import { useIsCompact } from '@/hooks/useMediaQuery';
import type { AankomendDebat, DebatKanaal, GevolgdDebat } from '@/types/debat';
import {
  KANAAL_LINK_TEKST,
  afloopBadge,
  filterDebatten,
  filterGevolgd,
  formatDebatRegel,
  formatGevolgdRegel,
  gevolgdeDebatten,
  kanaalActie,
  kanStarten,
  bewaarGekozenTeam,
  kiesTeam,
  leesGekozenTeam,
  standBadge,
  verdeelDebatten,
  volgBadge,
  zichtbareKanalen,
  startMelding,
} from './debatten';
import { Select } from '@/components/common/Select';

interface DebatRowProps {
  debat: AankomendDebat;
  teamId: string | null;
  canStart: boolean;
  pending: boolean;
  busy: boolean;
  /** The sessie a stop or a resume is under way for, if any. */
  pendingSessieId: string | null;
  onStart: (debat: AankomendDebat) => void;
  onStop: (debat: AankomendDebat, kanaal: DebatKanaal) => void;
  onHervat: (kanaal: DebatKanaal) => void;
}

/** The action that opens a page outside the app; none without an address. */
function openActie(text: string, url: string | null): MenuAction[] {
  return url ? [{ text, icon: 'external-link', onSelect: () => window.open(url, '_blank', 'noopener') }] : [];
}

/** A debate: the row opens the agenda, and what the bot can do with it is behind the dots. */
function DebatRow({ debat, teamId, canStart, pending, busy, pendingSessieId, onStart, onStop, onHervat }: DebatRowProps) {
  const kanalen = zichtbareKanalen(debat, teamId);
  const [badge, volgt] = [standBadge(debat), volgBadge(debat, kanalen)];
  const status = badge ?? volgt;
  const bezig = busy || pending || pendingSessieId !== null;
  const acties: MenuAction[] = [];
  for (const kanaal of kanalen) {
    // With several channels the name says which one the action is about.
    const naam = kanalen.length > 1 ? ` ~${kanaal.channel_name}` : '';
    acties.push(...openActie(`${KANAAL_LINK_TEKST}${naam}`, kanaal.channel_url));
    const actie = kanaalActie(debat, kanaal);
    if (actie === 'stoppen') {
      acties.push({ text: `Stoppen met volgen${naam}`, icon: 'media-pause', disabled: bezig, onSelect: () => onStop(debat, kanaal) });
    } else if (actie === 'hervatten') {
      acties.push({ text: `Weer volgen${naam}`, icon: 'media-play', disabled: bezig, onSelect: () => onHervat(kanaal) });
    }
  }
  return (
    <LijstRij
      titel={debat.onderwerp}
      extern={debat.agenda_url ?? undefined}
      feiten={[
        formatDebatRegel(debat, kanalen),
        badge && volgt?.label,
        // Without the team's url name there is nothing to link to; the name
        // alone still tells which channel to look for.
        ...kanalen.filter((kanaal) => !kanaal.channel_url).map((kanaal) => `~${kanaal.channel_name}`),
      ]}
      status={status && { tekst: status.label, kleur: status.color }}
      knop={kanStarten(debat, kanalen, canStart)
        ? { tekst: 'Kanaal opzetten', icon: 'microphone', onClick: () => onStart(debat), disabled: bezig }
        : undefined}
      acties={acties}
    />
  );
}

function GevolgdRow({ debat }: { debat: GevolgdDebat }) {
  const badge = afloopBadge(debat);
  return (
    <LijstRij
      titel={debat.onderwerp}
      extern={debat.agenda_url ?? undefined}
      feiten={[formatGevolgdRegel(debat), !debat.kanaal.channel_url && `~${debat.kanaal.channel_name}`]}
      status={badge && { tekst: badge.label, kleur: badge.color }}
      acties={openActie(KANAAL_LINK_TEKST, debat.kanaal.channel_url)}
    />
  );
}

/**
 * The debates the teams of this person followed that are over, newest first.
 *
 * Nothing at all while there are none: most people open this page before
 * their team ever followed a debate, and an empty box says nothing to them.
 * The search works on what has been read so far.
 */
function GevolgdSection({ search }: { search: string }) {
  const { data, isLoading, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useGevolgdeDebatten();
  const alle = useMemo(() => gevolgdeDebatten(data?.pages ?? []), [data]);
  const debatten = useMemo(() => filterGevolgd(alle, search), [alle, search]);

  if (isLoading) return <LoadingSpinner padding="32" />;
  if (alle.length === 0) return null;
  // Nothing matches and nothing more to read: the search says so above.
  if (debatten.length === 0 && !hasNextPage) return null;

  return (
    <nldd-container gap="8">
      <nldd-title size="display-6"><h2>Eerder gevolgd</h2></nldd-title>
      {debatten.length > 0 ? (
        <nldd-list appearance="box-base" accessible-label="Debatten die eerder gevolgd zijn">
          {debatten.map((debat) => (
            <GevolgdRow key={debat.sessie_id} debat={debat} />
          ))}
        </nldd-list>
      ) : (
        <nldd-text size="sm" color="secondary">
          <p>Geen eerder gevolgd debat tot nu toe past bij deze zoekterm.</p>
        </nldd-text>
      )}
      {hasNextPage && (
        <nldd-container layout="row" horizontal-alignment="center">
          <NlddButton
            variant="secondary"
            size="sm"
            text="Meer tonen"
            accessibleLabel="Meer eerder gevolgde debatten tonen"
            loading={isFetchingNextPage}
            disabled={isFetchingNextPage}
            onClick={() => void fetchNextPage()}
          />
        </nldd-container>
      )}
    </nldd-container>
  );
}

export function DebattenPage() {
  const { data, isLoading } = useAankomendeDebatten();
  const start = useStartDebat();
  const stop = useStopDebat();
  const hervat = useHervatDebat();
  const { showSuccess, showError } = useToast();
  const compact = useIsCompact();
  const [search, setSearch] = useState('');
  // The debate someone pressed stop for, until they confirm or back out.
  const [stopKandidaat, setStopKandidaat] = useState<{
    debat: AankomendDebat;
    kanaal: DebatKanaal;
  } | null>(null);
  const [chosenTeam, setChosenTeam] = useState<string | null>(leesGekozenTeam);

  const teams = useMemo(() => data?.teams ?? [], [data]);
  const team = kiesTeam(teams, chosenTeam);
  const teamId = team?.team_id ?? null;
  // No permission check here, like the Kamerstukken page: the frontend only
  // knows permissions once a person is resolved, and the backend refuses a
  // start that is not allowed.
  const canStart = team?.can_create_channel ?? false;

  const { nu, dagen } = useMemo(
    () => verdeelDebatten(filterDebatten(data?.debatten ?? [], search)),
    [data, search],
  );

  const handleStart = useCallback(
    (debat: AankomendDebat) => {
      if (!teamId) return;
      start.mutate(
        { activiteitId: debat.activiteit_id, teamId },
        {
          onSuccess: (result) => {
            const { tekst, fout } = startMelding(result, team?.team_name);
            (fout ? showError : showSuccess)(tekst);
          },
        },
      );
    },
    [start, teamId, team, showError, showSuccess],
  );

  const handleStop = useCallback((debat: AankomendDebat, kanaal: DebatKanaal) => {
    setStopKandidaat({ debat, kanaal });
  }, []);

  const executeStop = () => {
    const sessieId = stopKandidaat?.kanaal.sessie_id;
    if (!sessieId) return;
    stop.mutate(
      { sessieId },
      {
        onSuccess: () => showSuccess('Het meeluisteren is gestopt. Het kanaal blijft bestaan.'),
        // Also after an error: the toast says what went wrong, and a dialog
        // that stays open would only offer the same button again.
        onSettled: () => setStopKandidaat(null),
      },
    );
  };

  const handleHervat = useCallback(
    (kanaal: DebatKanaal) => {
      if (!kanaal.sessie_id) return;
      hervat.mutate(
        { sessieId: kanaal.sessie_id },
        { onSuccess: () => showSuccess('Het debat wordt weer gevolgd.') },
      );
    },
    [hervat, showSuccess],
  );

  // Only without data. A refetch that fails in the background (after a
  // start, or when the window gets focus) must not wipe a list that is there.
  if (!data) {
    if (isLoading) return <LoadingSpinner padding="64" />;
    return (
      <nldd-container gap="24">
        <EmptyState
          icon="exclamation-triangle"
          title="De agenda is nu niet op te halen"
          description="Probeer het over een paar minuten opnieuw."
        />
        {/* What was followed comes from our own database, so it is still there. */}
        <GevolgdSection search="" />
      </nldd-container>
    );
  }

  const aantal = nu.length + dagen.reduce((som, dag) => som + dag.debatten.length, 0);

  const handleTeam = (teamId: string) => {
    setChosenTeam(teamId);
    bewaarGekozenTeam(teamId);
  };

  const melding =
    data.mattermost_melding ??
    (team && !team.can_create_channel
      ? 'De bot mag in dit team geen kanalen aanmaken. Een Mattermost-beheerder kan dat aanzetten.'
      : null);
  // Several teams and none chosen: say so, instead of a page without buttons.
  const kiesEerst = !data.mattermost_melding && teams.length > 1 && team === null;

  // One thing at a time: a second press while the first is under way would
  // race it.
  const busy = start.isPending || stop.isPending || hervat.isPending;
  const pendingSessieId =
    (stop.isPending ? stop.variables?.sessieId : null) ??
    (hervat.isPending ? hervat.variables?.sessieId : null) ??
    null;
  const renderRow = (debat: AankomendDebat) => (
    <DebatRow
      key={debat.activiteit_id}
      debat={debat}
      teamId={teamId}
      canStart={canStart}
      pending={start.isPending && start.variables?.activiteitId === debat.activiteit_id}
      busy={busy}
      pendingSessieId={pendingSessieId}
      onStart={handleStart}
      onStop={handleStop}
      onHervat={handleHervat}
    />
  );

  // No filter but the team a new channel goes into; with one team there is
  // nothing to choose.
  const teamKeuze = teams.length > 1 && (
    <nldd-container {...(compact ? {} : { width: '240px' })}>
      <Select
        aria-label="Kanaal komt in team"
        value={teamId ?? ''}
        onChange={(e) => handleTeam(e.target.value)}
        options={[
          ...(teamId ? [] : [{ value: '', label: 'Kies een team' }]),
          ...teams.map((t) => ({ value: t.team_id, label: `Kanaal in ${t.team_name ?? t.team_id}` })),
        ]}
      />
    </nldd-container>
  );

  return (
    <nldd-container gap="24" sm-gap="16">
      <nldd-container gap="8">
        <PageToolbar
          search={{ value: search, onChange: setSearch, label: 'Zoek in debatten' }}
          found={aantal === 1 ? '1 vergadering' : `${aantal} vergaderingen`}
          filters={!compact && teamKeuze}
        />
        {/* Not in the sheet with filters: without a team nothing can start. */}
        {compact && teamKeuze}
      </nldd-container>

      {melding && (
        <nldd-text size="sm" color="secondary">
          <p>{melding} Kanalen opzetten kan hier nu niet; de agenda hieronder klopt wel.</p>
        </nldd-text>
      )}

      {kiesEerst && (
        <nldd-text size="sm" color="secondary">
          <p>
            Kies hierboven eerst het Mattermost-team waar het kanaal in moet komen. Daarna
            verschijnt per vergadering de knop om een kanaal op te zetten.
          </p>
        </nldd-text>
      )}

      {nu.length > 0 && (
        <nldd-container gap="8">
          <nldd-title size="display-6"><h2>Nu bezig</h2></nldd-title>
          <nldd-list appearance="box-base" accessible-label="Debatten die nu bezig zijn">
            {nu.map(renderRow)}
          </nldd-list>
        </nldd-container>
      )}

      {nu.length > 0 && dagen.length === 0 ? null : dagen.length === 0 ? (
        <EmptyState
          icon="magnifier"
          title="Geen debatten gevonden"
          description={
            search
              ? 'Geen komende vergadering past bij deze zoekterm.'
              : 'Er staan de komende weken geen openbare vergaderingen op de agenda.'
          }
        />
      ) : (
        dagen.map((dag) => (
          <nldd-container key={dag.key} gap="8">
            <nldd-title size="display-6"><h2>{dag.label}</h2></nldd-title>
            <nldd-list appearance="box-base" accessible-label={`Debatten op ${dag.label}`}>
              {dag.debatten.map(renderRow)}
            </nldd-list>
          </nldd-container>
        ))
      )}

      <GevolgdSection search={search} />

      <ConfirmDialog
        open={!!stopKandidaat}
        onClose={() => setStopKandidaat(null)}
        onConfirm={executeStop}
        title="Stoppen met volgen"
        confirmLabel="Stoppen met volgen"
        cancelLabel="Blijven volgen"
        loading={stop.isPending}
      >
        {stopKandidaat
          ? `De bot stopt met meeluisteren bij ${stopKandidaat.debat.onderwerp} en zet geen tijdlijn en geen tekst meer in ~${stopKandidaat.kanaal.channel_name}. Het kanaal blijft bestaan, en zolang het debat loopt kun je het volgen hervatten.`
          : ''}
      </ConfirmDialog>
    </nldd-container>
  );
}
