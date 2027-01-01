import { useCallback, useRef, useState, type ReactNode, type Ref } from 'react';

import { getLeadUpdateEmlUrl } from '@/api/leadUpdates';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { DetailSection } from '@/components/common/DetailSection';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { RichTextEditor } from '@/components/common/RichTextEditor';
import { useOngeslagen } from '@/components/common/ongeslagen';
import { ActionMenu, type MenuAction } from '@/components/nldd/ActionMenu';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddActionText } from '@/components/nldd/NlddLink';
import { PersonName } from '@/components/people/PersonName';
import { useAuth } from '@/contexts/AuthContext';
import { useCreateLeadActivity, useDeleteLeadActivity } from '@/hooks/useLeads';
import { useDeleteLeadUpdate, useLeadUpdates, usePublishLeadUpdate, useUnpublishLeadUpdate } from '@/hooks/useLeadUpdates';
import { LEAD_ACTIVITY_TYPE_LABELS, LeadActivityType } from '@/types';
import type { Lead, LeadActivity, LeadUpdatePost } from '@/types';
import { timeAgo } from '@/utils/dates';
import { regels } from '@/utils/regels';
import { richTextToPlain } from '@/utils/richtext';
import { kort } from '@/utils/tekst';
import { LeadUpdateVenster } from './LeadUpdateVenster';

const ICONEN: Record<LeadActivityType, string> = {
  [LeadActivityType.NOTE]: 'message-rectangle-text',
  [LeadActivityType.STAGE_CHANGE]: 'arrow-right',
  [LeadActivityType.MEETING]: 'person',
  [LeadActivityType.CALL]: 'at',
  [LeadActivityType.EMAIL]: 'envelope',
  [LeadActivityType.EVALUATIE]: 'file-text',
};

const SOORTEN = Object.entries(LEAD_ACTIVITY_TYPE_LABELS)
  .filter(([value]) => value !== LeadActivityType.STAGE_CHANGE)
  .map(([value, label]) => ({ value, label }));

/** Zoveel regels staan er meteen; de rest achter een knop, zodat wat aan de lead hangt in de buurt blijft. */
const EERST = 5;

type LeadMetActiviteiten = Pick<Lead, 'id'> & { activities: LeadActivity[] };

interface Props {
  lead: LeadMetActiviteiten;
  /** Waar `LaatsteGebeurtenis` heen scrolt. */
  plek?: Ref<HTMLElement>;
  publiekVast: boolean;
  /** Nieuwe update, geopend via Toevoegen. */
  nieuweUpdate: boolean;
  onNieuweUpdateKlaar: () => void;
}

/** Activiteiten en updates door elkaar: concepten vooraan, dan het nieuwste. */
function useGebeurtenissen(lead: LeadMetActiviteiten) {
  const { data: updates = [] } = useLeadUpdates(lead.id);
  return [
    ...lead.activities.map((activiteit) => ({ op: activiteit.created_at, concept: false, activiteit, update: null })),
    ...updates.map((update) => ({ op: update.published_at ?? update.created_at, concept: !update.published_at, activiteit: null, update })),
  ].sort((a, b) => Number(b.concept) - Number(a.concept) || Date.parse(b.op) - Date.parse(a.op));
}

/**
 * Het laatste wat er gebeurde, in één regel onder de titel: de tijdlijn zelf
 * staat op een telefoon buiten beeld. Een concept is nog niet gebeurd.
 */
export function LaatsteGebeurtenis({ lead, onNaarTijdlijn }: { lead: LeadMetActiviteiten; onNaarTijdlijn: () => void }) {
  const laatste = useGebeurtenissen(lead).find((g) => !g.concept);
  if (!laatste) return null;
  const { activiteit, update } = laatste;
  const soort = activiteit ? LEAD_ACTIVITY_TYPE_LABELS[activiteit.activity_type] : 'Update';
  const tekst = kort((activiteit ? richTextToPlain(activiteit.content) : update!.titel).replace(/\s+/g, ' ').trim(), 80);
  return (
    <nldd-text size="sm" color="secondary">
      <p>
        <NlddActionText text={`${soort}, ${timeAgo(laatste.op).toLowerCase()}`} onClick={onNaarTijdlijn} />
        {tekst && `: ${tekst}`}
      </p>
    </nldd-text>
  );
}

/**
 * Wat er met een lead gebeurd is: notities, gesprekken, mail, faseovergangen
 * en updates in één lijst, het nieuwste bovenaan, met één invoerveld. Een
 * concept-update staat vooraan: die wacht nog op iemand.
 */
export function LeadTijdlijn({ lead, plek, publiekVast, nieuweUpdate, onNieuweUpdateKlaar }: Props) {
  const [alles, setAlles] = useState(false);
  const [bewerkt, setBewerkt] = useState<LeadUpdatePost | null>(null);

  const regelsVan = useGebeurtenissen(lead);
  const zichtbaar = alles ? regelsVan : regelsVan.slice(0, EERST);

  return (
    <DetailSection title="Wat er gebeurd is" count={regelsVan.length}>
      <nldd-container gap="16">
        <nldd-container ref={plek}>
          <NieuweRegel leadId={lead.id} />
        </nldd-container>
        {zichtbaar.map(({ activiteit, update }) =>
          activiteit ? (
            <ActiviteitRegel key={activiteit.id} leadId={lead.id} activiteit={activiteit} />
          ) : (
            <UpdateRegel key={update!.id} leadId={lead.id} update={update!} publiekVast={publiekVast} onBewerken={() => setBewerkt(update)} />
          ),
        )}
        {regelsVan.length > zichtbaar.length && (
          <nldd-container layout="row">
            <NlddButton variant="secondary" size="sm" onClick={() => setAlles(true)} text={`Toon alle ${regelsVan.length}`} />
          </nldd-container>
        )}
      </nldd-container>
      {(nieuweUpdate || bewerkt) && (
        <LeadUpdateVenster
          leadId={lead.id}
          post={bewerkt ?? undefined}
          publiekVast={publiekVast}
          onClose={() => {
            setBewerkt(null);
            onNieuweUpdateKlaar();
          }}
        />
      )}
    </DetailSection>
  );
}

/** Eén regel: wie, wat en wanneer klein bovenaan, de inhoud eronder. */
function Regel({ icoon, naam, naamId, wat, acties, children }: {
  icoon: string;
  naam?: string | null;
  naamId?: string | null;
  wat: ReactNode;
  acties: MenuAction[];
  children: ReactNode;
}) {
  return (
    <nldd-container layout="row" gap="12" vertical-alignment="top">
      <nldd-icon icon={icoon} size="20" color="secondary" aria-hidden="true" />
      <nldd-container gap="2" grow width="0">
        <nldd-container layout="wrap" gap="4" vertical-alignment="center">
          {naam && <PersonName id={naamId ?? null} naam={naam} size="xs" />}
          <nldd-text size="xs" color="secondary"><p>{wat}</p></nldd-text>
        </nldd-container>
        {children}
      </nldd-container>
      <ActionMenu accessibleLabel="Acties voor deze regel" size="sm" actions={acties} />
    </nldd-container>
  );
}

function ActiviteitRegel({ leadId, activiteit: a }: { leadId: string; activiteit: LeadActivity }) {
  const { person } = useAuth();
  const verwijder = useDeleteLeadActivity();
  const [weg, setWeg] = useState(false);
  const magWeg = !!person && (person.is_admin || (person.id !== null && a.author_id === person.id));
  const uitMattermost = a.metadata_?.source === 'mattermost';
  const permalink = a.metadata_?.mm_permalink;
  const acties: MenuAction[] = [
    ...(uitMattermost && typeof permalink === 'string' ? [{ text: 'Open in Mattermost', icon: 'external-link', href: permalink }] : []),
    ...(magWeg ? [{ text: 'Verwijderen', icon: 'trash', destructive: true, onSelect: () => setWeg(true) }] : []),
  ];
  return (
    <Regel
      icoon={ICONEN[a.activity_type]}
      naam={a.author_naam}
      naamId={a.author_id}
      wat={`${LEAD_ACTIVITY_TYPE_LABELS[a.activity_type]} · ${timeAgo(a.created_at)}${uitMattermost ? ' · via Mattermost' : ''}`}
      acties={acties}
    >
      <RichTextDisplay content={a.content} fallback="" />
      {a.uitkomst && <Deel label="Uitkomst" tekst={a.uitkomst} />}
      {a.vervolgacties && <Deel label="Vervolgacties" tekst={a.vervolgacties} />}
      <ConfirmDialog
        open={weg}
        onClose={() => setWeg(false)}
        onConfirm={() => {
          verwijder.mutate({ leadId, activityId: a.id });
          setWeg(false);
        }}
        title="Activiteit verwijderen"
        confirmLabel="Verwijder activiteit"
        cancelLabel="Behoud activiteit"
        variant="danger"
      >
        Weet je zeker dat je deze activiteit wilt verwijderen? Deze actie kan niet ongedaan worden gemaakt.
      </ConfirmDialog>
    </Regel>
  );
}

function Deel({ label, tekst }: { label: string; tekst: string }) {
  return (
    <nldd-container gap="2" padding-top="4">
      <nldd-text size="xs" weight="medium" color="secondary"><p>{label}</p></nldd-text>
      <nldd-text size="sm"><p>{regels(tekst)}</p></nldd-text>
    </nldd-container>
  );
}

function UpdateRegel({ leadId, update: u, publiekVast, onBewerken }: {
  leadId: string;
  update: LeadUpdatePost;
  publiekVast: boolean;
  onBewerken: () => void;
}) {
  const publiceer = usePublishLeadUpdate();
  const haalEraf = useUnpublishLeadUpdate();
  const verwijder = useDeleteLeadUpdate();
  const [weg, setWeg] = useState(false);
  const ids = { leadId, postId: u.id };
  const buiten = !!u.published_at;
  return (
    <Regel
      icoon="megaphone"
      naam={u.published_by_naam}
      naamId={u.published_by_id}
      wat={buiten ? `Update · ${timeAgo(u.published_at!)}` : `Concept-update · ${timeAgo(u.created_at)}`}
      acties={[
        { text: 'Bewerken', icon: 'pencil', onSelect: onBewerken },
        { text: 'Open als mail in Outlook', icon: 'envelope', href: getLeadUpdateEmlUrl(leadId, u.id) },
        buiten
          ? { text: 'Van de publieke pagina halen', icon: 'eye-slash', onSelect: () => haalEraf.mutate(ids) }
          : { text: 'Publiceren', icon: 'globe', disabled: publiekVast && !!u.body_public, onSelect: () => publiceer.mutate(ids) },
        { text: 'Verwijderen', icon: 'trash', destructive: true, onSelect: () => setWeg(true) },
      ]}
    >
      <nldd-text size="sm" weight="medium"><p>{u.titel}</p></nldd-text>
      {u.body_public && <nldd-text size="sm" color="secondary"><p>{kort(richTextToPlain(u.body_public))}</p></nldd-text>}
      <ConfirmDialog
        open={weg}
        onClose={() => setWeg(false)}
        onConfirm={() => {
          verwijder.mutate(ids);
          setWeg(false);
        }}
        title="Update verwijderen?"
        confirmLabel="Verwijder update"
        cancelLabel="Behoud update"
        variant="danger"
      >
        Weet je zeker dat je deze update wilt verwijderen?
      </ConfirmDialog>
    </Regel>
  );
}

/** Het ene invoerveld. Wat voor regel het is, kies je zodra er iets staat. */
function NieuweRegel({ leadId }: { leadId: string }) {
  const maak = useCreateLeadActivity();
  const [tekst, setTekst] = useState('');
  const [soort, setSoort] = useState<LeadActivityType>(LeadActivityType.NOTE);
  const [uitkomst, setUitkomst] = useState('');
  const [vervolg, setVervolg] = useState('');
  const leeg = !richTextToPlain(tekst).trim();
  const evaluatie = soort === LeadActivityType.EVALUATIE;
  useOngeslagen(!leeg);

  const voegToe = () => {
    if (leeg || maak.isPending) return;
    maak.mutate(
      {
        leadId,
        data: {
          content: tekst,
          activity_type: soort,
          uitkomst: evaluatie ? uitkomst.trim() || null : null,
          vervolgacties: evaluatie ? vervolg.trim() || null : null,
        },
      },
      {
        onSuccess: () => {
          setTekst('');
          setSoort(LeadActivityType.NOTE);
          setUitkomst('');
          setVervolg('');
        },
      },
    );
  };

  return (
    <nldd-container gap="8">
      <RichTextEditor value={tekst} onChange={setTekst} placeholder="Schrijf een notitie. @ noemt iemand." rows={1} />
      {!leeg && evaluatie && (
        <nldd-container layout="grid" column-count={2} sm-column-count={1} gap="8">
          <Tekstvak value={uitkomst} onChange={setUitkomst} label="Uitkomst van de evaluatie" />
          <Tekstvak value={vervolg} onChange={setVervolg} label="Vervolgacties" />
        </nldd-container>
      )}
      {!leeg && (
        <nldd-container layout="row" gap="8" vertical-alignment="center" horizontal-alignment="right">
          <nldd-container width="fit-content" min-width="160px">
            <CreatableSelect
              value={soort}
              onChange={(v) => setSoort(v as LeadActivityType)}
              options={SOORTEN}
              placeholder="Soort"
              searchable={false}
              required
            />
          </nldd-container>
          <NlddButton onClick={voegToe} loading={maak.isPending} text="Voeg toe" />
        </nldd-container>
      )}
    </nldd-container>
  );
}

function Tekstvak({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));
  return <nldd-multi-line-text-field ref={ref} value={value} placeholder={label} rows={2} accessible-label={label} width="full" />;
}
