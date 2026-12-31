import { useCallback, useMemo, useRef, useState } from 'react';
import { errorDetail } from '@/api/client';
import type { LidmaatschapScope } from '@/api/smoelenboek';
import { Select } from '@/components/common/Select';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import {
  useLidmaatschapBeheer,
  useLidmaatschapOpties,
  useLidmaatschappen,
} from '@/hooks/useSmoelenboek';
import { useFormCheck } from '@/hooks/useFormCheck';

function KanaalVinkje({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(
    ref,
    'change',
    useCallback(
      (e: Event) => onChange(Boolean((e as CustomEvent<{ checked?: boolean }>).detail?.checked)),
      [onChange],
    ),
  );
  return <nldd-checkbox-field ref={ref} label={label} checked={orUndef(checked)} />;
}

/**
 * Which Mattermost team and channels go with this eenheid or
 * samenwerkingsverband. Whoever is placed here (or joins) is added to them;
 * nobody is removed automatically.
 */
export function MattermostLidmaatschapSection({
  scope,
  scopeId,
  kanBeheren,
}: {
  scope: LidmaatschapScope;
  scopeId: string;
  kanBeheren: boolean;
}) {
  const { data: koppelingen = [] } = useLidmaatschappen(scope, scopeId);
  const [bewerken, setBewerken] = useState(false);
  const { data: opties, error: optiesFout } = useLidmaatschapOpties(scope, scopeId, kanBeheren && bewerken);
  const beheer = useLidmaatschapBeheer();
  const [team, setTeam] = useState('');
  const [kanalen, setKanalen] = useState<Set<string>>(new Set());
  const [fout, setFout] = useState('');

  const teamKanalen = useMemo(
    () => (opties?.kanalen ?? []).filter((k) => k.team_id === team),
    [opties?.kanalen, team],
  );
  const gekozenTeam = opties?.teams.find((t) => t.team_id === team);

  const { errors, check } = useFormCheck({ team: !team && 'Er moet een team gekozen zijn.' }, bewerken);

  if (!kanBeheren && koppelingen.length === 0) return null;

  const opslaan = async () => {
    if (!check()) return;
    setFout('');
    try {
      await beheer.create.mutateAsync({
        scope_type: scope,
        scope_id: scopeId,
        team_id: team,
        channel_ids: [...kanalen],
        met_subeenheden: true,
      });
      setBewerken(false);
      setTeam('');
      setKanalen(new Set());
    } catch (e) {
      setFout(errorDetail(e) || 'Opslaan is niet gelukt.');
    }
  };

  return (
    <nldd-container gap="12">
      <nldd-title size="display-6"><h3>Mattermost</h3></nldd-title>
      <nldd-text size="sm" color="secondary">
        <p>
          {scope === 'eenheid'
            ? 'Wie hier of in een onderliggende eenheid geplaatst wordt, komt in deze teams en kanalen.'
            : 'Wie hier lid wordt, komt in deze teams en kanalen.'}
        </p>
      </nldd-text>

      {koppelingen.map((k) => (
        <nldd-container key={k.id} layout="row" gap="8" vertical-alignment="center">
          <nldd-container gap="2">
            <nldd-text size="sm" weight="medium"><p>{k.team_naam ?? k.team_id}</p></nldd-text>
            <nldd-text size="xs" color="secondary">
              <p>{k.kanaal_namen.length ? k.kanaal_namen.join(', ') : 'Alleen het team'}</p>
            </nldd-text>
          </nldd-container>
          <nldd-spacer size="flexible" direction="horizontal" />
          {kanBeheren && (
            <NlddIconButton
              icon="trash"
              accessibleLabel={`Koppeling met ${k.team_naam ?? k.team_id} verwijderen`}
              variant="neutral-transparent"
              size="sm"
              onClick={() => beheer.remove.mutate(k.id)}
            />
          )}
        </nldd-container>
      ))}

      {kanBeheren && !bewerken && (
        <nldd-container layout="row">
          <NlddButton text="Team koppelen" startIcon="plus" variant="secondary" size="sm" onClick={() => setBewerken(true)} />
        </nldd-container>
      )}

      {kanBeheren && bewerken && optiesFout && (
        <nldd-banner variant="critical" size="sm" text={errorDetail(optiesFout) || 'De teams zijn niet op te halen.'} />
      )}
      {kanBeheren && bewerken && opties && !opties.ingeschakeld && (
        <nldd-banner variant="warning" size="sm" text="Mattermost staat uit." />
      )}

      {kanBeheren && bewerken && opties?.ingeschakeld && (
        <nldd-card background="tinted">
          <nldd-container gap="12" padding="16">
            <Select
              label="Team"
              value={team}
              onChange={(e) => {
                setTeam(e.target.value);
                // Saving replaces the channels of this team, so start from what is linked.
                setKanalen(new Set(koppelingen.find((k) => k.team_id === e.target.value)?.channel_ids));
              }}
              placeholder="Kies een team"
              required
              error={errors.team}
              options={opties.teams.map((t) => ({ value: t.team_id, label: t.naam }))}
            />
            {opties.teams.length === 0 && (
              <nldd-text size="sm" color="secondary">
                <p>Je kunt alleen teams en privékanalen koppelen waar je zelf in zit. Koppel eerst je eigen Mattermost-account via Instellingen, of vraag een systeembeheerder.</p>
              </nldd-text>
            )}
            {gekozenTeam?.bot_mag_toevoegen === false && (
              <nldd-banner
                variant="warning"
                size="sm"
                text="De bot mag in dit team geen mensen toevoegen. Maak de bot teambeheerder in Mattermost."
              />
            )}
            {team && teamKanalen.length === 0 && (
              <nldd-text size="sm" color="secondary">
                <p>In dit team is geen kanaal te kiezen. De bot moet in het kanaal zitten, en jijzelf ook als het een privékanaal is.</p>
              </nldd-text>
            )}
            {teamKanalen.map((k) => (
              <KanaalVinkje
                key={k.channel_id}
                label={k.is_private ? `${k.naam} (privé)` : k.naam}
                checked={kanalen.has(k.channel_id)}
                onChange={(aan) =>
                  setKanalen((huidig) => {
                    const nieuw = new Set(huidig);
                    if (aan) nieuw.add(k.channel_id);
                    else nieuw.delete(k.channel_id);
                    return nieuw;
                  })
                }
              />
            ))}
            {fout && <nldd-banner variant="critical" size="sm" text={fout} />}
            <nldd-container layout="row" gap="8">
              <NlddButton
                text="Bewaar"
                variant="primary"
                size="sm"
                loading={beheer.create.isPending}
                onClick={opslaan}
              />
              <NlddButton text="Annuleer" variant="neutral-transparent" size="sm" onClick={() => setBewerken(false)} />
            </nldd-container>
          </nldd-container>
        </nldd-card>
      )}
    </nldd-container>
  );
}
