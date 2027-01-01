import { useState, type ReactNode } from 'react';

import { ApiError } from '@/api/client';
import { Badge } from '@/components/common/Badge';
import { DetailSection } from '@/components/common/DetailSection';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { faseNaam } from '@/hooks/useCasusFases';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import { usePersoonWerk, useZetPersoonFocus } from '@/hooks/useInitiatiefRollen';
import {
  ISSUE_STATUS_COLORS,
  ISSUE_STATUS_LABELS,
  LEAD_STAGE_LABELS,
  TASK_STATUS_LABELS,
  issueSoortLabel,
} from '@/types';
import type { InitiatiefDetail } from '@/types';
import { formatDateShort, isOverdue } from '@/utils/dates';
import { casusPath, vraagPath } from '@/utils/initiatiefRoutes';
import { EisenLijst } from '../EisenLijst';

const LEAD_ALS_LABELS: Record<string, string> = { eigenaar: 'Verantwoordelijke', aanbrenger: 'Aanbrenger' };
const CASUS_ROL_LABELS: Record<string, string> = { trekker: 'Trekker', teamlid: 'Teamlid' };

/**
 * Wat één persoon binnen dit initiatief draagt: focus, rollen, interesse in
 * open rollen, leads, casussen, open onderzoeksvragen en issues, en open
 * taken. Alleen werk uit dit initiatief; elke regel opent het werk zelf, een
 * rol in het zijpaneel.
 */
export function PersoonWerkScherm({
  initiatief,
  personId,
  canEdit,
  onTerug,
  onKiesRol,
}: {
  initiatief: InitiatiefDetail;
  personId: string;
  canEdit: boolean;
  onTerug: () => void;
  onKiesRol: (rolId: string) => void;
}) {
  const { data: werk, isLoading, error, refetch } = usePersoonWerk(initiatief.id, personId);
  const { columns } = useLeadColumns(initiatief.id);
  const { openLeadDetail } = useLeadDetail();
  const { openTaskDetail } = useTaskDetail();
  const rollenAan = !!initiatief.rollen_enabled;

  const terug = (
    <nldd-container horizontal-alignment="left">
      <NlddButton variant="neutral-transparent" size="sm" startIcon="arrow-left" onClick={onTerug} text="Alle mensen" />
    </nldd-container>
  );

  if (isLoading) {
    return (
      <nldd-container gap="16">
        {terug}
        <nldd-container layout="row" horizontal-alignment="center" padding="48">
          <LoadingSpinner />
        </nldd-container>
      </nldd-container>
    );
  }
  if (!werk) {
    // 404: geen lid en geen werk hier. Elke andere fout is geen antwoord.
    const mislukt = error && !(error instanceof ApiError && error.status === 404);
    return (
      <nldd-container gap="16">
        {terug}
        {mislukt ? (
          <LoadError what="Het werk van deze persoon" singular onRetry={refetch} />
        ) : (
          <nldd-text size="sm" color="secondary"><p>Deze persoon is niet gevonden.</p></nldd-text>
        )}
      </nldd-container>
    );
  }

  return (
    <nldd-container gap="20">
      {terug}
      <nldd-container gap="4">
        <nldd-text size="display-3"><p>{werk.person.naam}</p></nldd-text>
        {!werk.is_lid && (
          <nldd-container horizontal-alignment="left">
            <Badge color="rood">Kan dit initiatief niet meer zien</Badge>
          </nldd-container>
        )}
      </nldd-container>

      <Focus
        key={werk.focus.join('|')}
        initiatiefId={initiatief.id}
        personId={personId}
        focus={werk.focus}
        canEdit={canEdit && werk.is_lid}
      />

      {rollenAan && (
        <Blok titel="Rollen" rijen={werk.rollen} leeg="Geen rol.">
          {(r) => <LijstRij key={r.id} titel={r.naam} feiten={[r.doel]} onOpen={() => onKiesRol(r.id)} />}
        </Blok>
      )}

      {rollenAan && werk.interesse.length > 0 && (
        <Blok titel="Interesse in open rollen" rijen={werk.interesse}>
          {(i) => (
            <LijstRij
              key={i.rol_id}
              titel={i.rol_naam}
              feiten={[i.invulling]}
              status={{ tekst: 'Open', kleur: 'oranje' }}
              onOpen={() => onKiesRol(i.rol_id)}
            />
          )}
        </Blok>
      )}

      <Blok titel="Leads" rijen={werk.leads} leeg="Geen leads.">
        {(l) => (
          <LijstRij
            key={l.id}
            titel={l.title}
            feiten={l.als.map((a) => LEAD_ALS_LABELS[a] ?? a)}
            status={{
              tekst: columns.find((k) => k.slug === l.stage)?.name ?? LEAD_STAGE_LABELS[l.stage] ?? l.stage,
              kleur: 'coolgray',
            }}
            onOpen={() => openLeadDetail(l.id)}
          />
        )}
      </Blok>

      {initiatief.casussen_enabled && (
        <>
          <Blok titel="Casussen" rijen={werk.casussen} leeg="Geen casussen.">
            {(c) => (
              <LijstRij
                key={c.id}
                titel={c.title}
                feiten={[CASUS_ROL_LABELS[c.rol] ?? c.rol]}
                status={{ tekst: faseNaam(initiatief.casus_fases ?? [], c.fase), kleur: 'coolgray' }}
                to={casusPath(initiatief.id, c.id)}
              />
            )}
          </Blok>

          <Blok titel="Open onderzoeksvragen" rijen={werk.issues} leeg="Geen open onderzoeksvragen.">
            {(i) => (
              <LijstRij
                key={i.id}
                titel={i.title}
                feiten={[issueSoortLabel(i), i.casus_title ?? 'zonder casus']}
                status={{ tekst: ISSUE_STATUS_LABELS[i.status], kleur: ISSUE_STATUS_COLORS[i.status] }}
                to={vraagPath(initiatief.id, i.id)}
              />
            )}
          </Blok>

          <Blok titel="Open taken" rijen={werk.open_taken} leeg="Geen open taken.">
            {(t) => (
              <LijstRij
                key={t.id}
                titel={t.title}
                feiten={[t.casus_title]}
                status={{ tekst: TASK_STATUS_LABELS[t.status], kleur: 'coolgray' }}
                datum={t.deadline ? { tekst: formatDateShort(t.deadline), laat: isOverdue(t.deadline) } : null}
                onOpen={() => openTaskDetail(t.id)}
              />
            )}
          </Blok>
        </>
      )}
    </nldd-container>
  );
}

function Blok<T>({ titel, rijen, leeg, children }: {
  titel: string;
  rijen: T[];
  leeg?: string;
  children: (rij: T) => ReactNode;
}) {
  return (
    <DetailSection title={titel} count={rijen.length}>
      {rijen.length === 0 && leeg ? (
        <Leeg tekst={leeg} />
      ) : (
        <Lijst rijen={rijen} label={titel} wat={titel.toLowerCase()}>{children}</Lijst>
      )}
    </DetailSection>
  );
}

function Leeg({ tekst }: { tekst: string }) {
  return <nldd-text size="sm" color="secondary"><p>{tekst}</p></nldd-text>;
}

/** De persoonlijke focus: een paar vrije regels, door het team bij te werken. */
function Focus({
  initiatiefId,
  personId,
  focus,
  canEdit,
}: {
  initiatiefId: string;
  personId: string;
  focus: string[];
  canEdit: boolean;
}) {
  const zet = useZetPersoonFocus();
  const [bewerken, setBewerken] = useState(false);
  const [regels, setRegels] = useState(focus);

  const opslaan = async () => {
    try {
      await zet.mutateAsync({ initiatiefId, personId, focus: regels.map((r) => r.trim()).filter(Boolean) });
      setBewerken(false);
    } catch {
      // de melding is al getoond
    }
  };

  return (
    <DetailSection
      title="Focus"
      count={focus.length}
      action={
        canEdit && !bewerken ? (
          <NlddButton variant="neutral-transparent" size="sm" startIcon="pencil" onClick={() => setBewerken(true)} text="Bewerken" />
        ) : undefined
      }
    >
      {bewerken ? (
        <nldd-container gap="8">
          <EisenLijst
            items={regels}
            onChange={setRegels}
            naam="Focuspunt"
            placeholder="Bijvoorbeeld: Napp naar productie"
            leeg="Nog geen focus. Voeg hieronder een punt toe."
            nieuwLabel="Nieuw focuspunt"
            max={20}
          />
          <nldd-container layout="row" gap="8">
            <NlddButton
              variant="secondary"
              size="sm"
              onClick={() => {
                setRegels(focus);
                setBewerken(false);
              }}
              text="Annuleer"
            />
            <NlddButton size="sm" onClick={() => void opslaan()} loading={zet.isPending} text="Bewaar" />
          </nldd-container>
        </nldd-container>
      ) : focus.length === 0 ? (
        <Leeg tekst="Nog geen focus." />
      ) : (
        <nldd-rich-text>
          <ul>
            {focus.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </nldd-rich-text>
      )}
    </DetailSection>
  );
}
