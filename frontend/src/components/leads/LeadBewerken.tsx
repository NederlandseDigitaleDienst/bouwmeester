import { useCallback, useRef, useState, type ReactNode } from 'react';

import { CreatableSelect } from '@/components/common/CreatableSelect';
import { Input } from '@/components/common/Input';
import { Modal } from '@/components/common/Modal';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { Select } from '@/components/common/Select';
import { isStilstand, type StilstandSoort } from '@/components/common/stilstand';
import { NlddButton } from '@/components/nldd/NlddButton';
import { eventValue, orUndef, useNlddEvent } from '@/components/nldd/events';
import { useFormCheck } from '@/hooks/useFormCheck';
import { useCreateInitiatief, useInitiatieven } from '@/hooks/useInitiatieven';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import { useAddTagToLead, useRemoveTagFromLead, useUpdateLead } from '@/hooks/useLeads';
import { useCreatePerson, usePeople } from '@/hooks/usePeople';
import { ENGAGEMENT_TYPE_LABELS, INITIATIEF_COLORS, LeadStage, formatFunctie } from '@/types';
import type { EngagementType, Lead, NodeTagResponse, LeadUpdate, Stilstand } from '@/types';
import { LeadStilstandModal } from './LeadStilstandModal';
import { publicationStatus } from './publicationStatus';

interface LeadBewerkenProps {
  lead: Lead;
  leadTags: NodeTagResponse[];
  /** De publieke tekst is hier niet te wijzigen: er loopt een casus, of je bent kijker. */
  publiekVast: boolean;
  /** Komt in de plaats van Bewaar, zoals tijdens het slepen van een bestand. */
  voet?: ReactNode;
  onKlaar: () => void;
}

/** Alle velden van een lead in één formulier, in de volgorde van het venster. */
export function LeadBewerken({ lead, leadTags, publiekVast, voet, onKlaar }: LeadBewerkenProps) {
  const { data: people } = usePeople();
  const { data: initiatieven } = useInitiatieven();
  const createInitiatief = useCreateInitiatief();
  const createPerson = useCreatePerson();
  const updateLead = useUpdateLead();
  const addTagToLead = useAddTagToLead();
  const removeTagFromLead = useRemoveTagFromLead();

  const [editTitle, setEditTitle] = useState(lead.title);
  const [editDescription, setEditDescription] = useState(lead.description ?? '');
  const [editOrganization, setEditOrganization] = useState(lead.organization ?? '');
  const [editStage, setEditStage] = useState<string>(lead.stage);
  const [editAssignee, setEditAssignee] = useState(lead.assignee_id ?? '');
  const [editNextAction, setEditNextAction] = useState(lead.next_action ?? '');
  const [editNextActionDate, setEditNextActionDate] = useState(lead.next_action_date ?? '');
  const [editInitiatiefId, setEditInitiatiefId] = useState(lead.initiatief_id ?? '');
  const [editTags, setEditTags] = useState(leadTags.map((lt) => lt.tag.name).join(', '));
  const [editEngagementType, setEditEngagementType] = useState<EngagementType | ''>(lead.engagement_type ?? '');
  const [editScoreStrategisch, setEditScoreStrategisch] = useState<number | ''>(lead.score_strategisch ?? '');
  const [editScorePolitiek, setEditScorePolitiek] = useState<number | ''>(lead.score_politiek ?? '');
  const [editScorePositie, setEditScorePositie] = useState<number | ''>(lead.score_positie ?? '');
  const [editPublicVisible, setEditPublicVisible] = useState(lead.public_visible);
  const [editPublicTitle, setEditPublicTitle] = useState(lead.public_title ?? '');
  const [editPublicSummary, setEditPublicSummary] = useState(lead.public_summary ?? '');

  const casusGestart = !!lead.casus_id;
  const { columns: stageKolommen } = useLeadColumns(editInitiatiefId || undefined);
  const editCasussenAan = !!initiatieven?.find((i) => i.id === editInitiatiefId)?.casussen_enabled;
  // Naar Koelkast of Gesloten vraagt eerst wie en waarom; dan pas opslaan.
  const [stilzetten, setStilzetten] = useState<StilstandSoort | null>(null);
  const { errors, check } = useFormCheck({ title: !editTitle.trim() && 'Een titel moet ingevuld zijn.' });

  const saveEdit = async (stilstand?: Stilstand) => {
    if (!check()) return;
    if (!stilstand && !casusGestart && editStage !== lead.stage && isStilstand(editStage)) {
      setStilzetten(editStage);
      return;
    }
    const tagList = editTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const data: LeadUpdate = {
      title: editTitle.trim(),
      description: editDescription.trim() || null,
      organization: editOrganization.trim() || null,
      // Met een casus volgen kolom en initiatief de casus: niet meesturen, die
      // kunnen intussen veranderd zijn.
      ...(casusGestart ? {} : { stage: editStage, initiatief_id: editInitiatiefId || null }),
      ...(stilstand ? { stilstand } : {}),
      assignee_id: editAssignee || null,
      next_action: editNextAction.trim() || null,
      next_action_date: editNextActionDate || null,
      engagement_type: editEngagementType || null,
      score_strategisch: editScoreStrategisch === '' ? null : editScoreStrategisch,
      score_politiek: editScorePolitiek === '' ? null : editScorePolitiek,
      score_positie: editScorePositie === '' ? null : editScorePositie,
      // Met een casus ligt de publieke tekst vast (de backend weigert een
      // wijziging met 409); alleen van de pagina halen gaat nog mee.
      ...(casusGestart
        ? editPublicVisible !== lead.public_visible
          ? { public_visible: editPublicVisible }
          : {}
        : {
            public_visible: editPublicVisible,
            public_title: editPublicTitle.trim() || null,
            public_summary: editPublicSummary.trim() || null,
          }),
    };

    // Update lead fields
    await updateLead.mutateAsync(
      { id: lead.id, data },
      {
        onSuccess: async () => {
          // Sync tags: remove tags not in the new list, add new ones
          const currentTagNames = leadTags.map((lt) => lt.tag.name);
          const toRemove = leadTags.filter((lt) => !tagList.includes(lt.tag.name));
          const toAdd = tagList.filter((name) => !currentTagNames.includes(name));

          for (const lt of toRemove) {
            try {
              await removeTagFromLead.mutateAsync({ leadId: lead.id, tagId: lt.tag.id });
            } catch {
              // Non-critical
            }
          }
          for (const name of toAdd) {
            try {
              await addTagToLead.mutateAsync({ leadId: lead.id, data: { tag_name: name } });
            } catch {
              // Non-critical
            }
          }
          onKlaar();
        },
      },
    );
  };

  return (
    <>
      <Modal
        form
        open
        onClose={onKlaar}
        title="Lead bewerken"
        dismissText="Annuleer"
        placement="right"
        size="lg"
        footer={voet ?? <NlddButton onClick={() => void saveEdit().catch(() => undefined)} loading={updateLead.isPending} text="Bewaar" />}
      >
        <nldd-container gap="16">
          <Input label="Titel" type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required error={errors.title} />
          <nldd-container layout="grid" column-count={2} sm-column-count={1} gap="16">
            <CreatableSelect
              label="Fase"
              value={editStage}
              disabled={casusGestart}
              onChange={(v) => setEditStage(v as LeadStage)}
              options={stageKolommen
                // Done volgt uit de casus; zelf kiezen kan niet.
                .filter((k) => k.slug !== LeadStage.DONE || editStage === k.slug || !editCasussenAan)
                .map((k) => ({ value: k.slug, label: k.name }))}
              placeholder="Kies een fase..."
              searchable={false}
              required
            />
            <CreatableSelect
              label="Verantwoordelijke"
              value={editAssignee}
              onChange={setEditAssignee}
              options={[
                { value: '', label: 'Niemand' },
                ...(people?.map((p) => ({
                  value: p.id,
                  label: p.naam,
                  description: formatFunctie(p.functie),
                })) ?? []),
              ]}
              placeholder="Zoek een persoon..."
              onCreate={async (name) => {
                const result = await createPerson.mutateAsync({ naam: name, force: true });
                return result?.id ?? null;
              }}
              createLabel="Nieuwe persoon aanmaken"
              onClear={editAssignee ? () => setEditAssignee('') : undefined}
            />
          </nldd-container>
          <nldd-container layout="grid" column-count={2} sm-column-count={1} gap="16">
            <Input label="Volgende actie" type="text" value={editNextAction} onChange={(e) => setEditNextAction(e.target.value)} />
            <Input label="Actiedatum" type="date" value={editNextActionDate} onChange={(e) => setEditNextActionDate(e.target.value)} />
          </nldd-container>
          <RichTextFormField
            label="Beschrijving"
            value={editDescription}
            onChange={setEditDescription}
            rows={5}
          />
          <Input label="Organisatie" type="text" value={editOrganization} onChange={(e) => setEditOrganization(e.target.value)} autoComplete="organization" />
          <CreatableSelect
            label="Initiatief"
            value={editInitiatiefId}
            disabled={casusGestart}
            onChange={setEditInitiatiefId}
            options={[
              { value: '', label: 'Geen initiatief' },
              ...(initiatieven?.map((i) => ({ value: i.id, label: i.naam })) ?? []),
            ]}
            placeholder="Selecteer initiatief..."
            onClear={editInitiatiefId ? () => setEditInitiatiefId('') : undefined}
            onCreate={async (name) => {
              const kleur = INITIATIEF_COLORS[Math.floor(Math.random() * INITIATIEF_COLORS.length)];
              const result = await createInitiatief.mutateAsync({ naam: name, kleur });
              return result.id;
            }}
            createLabel="Nieuw initiatief"
          />
          <Input
            label="Tags"
            type="text"
            value={editTags}
            onChange={(e) => setEditTags(e.target.value)}
            placeholder="Komma-gescheiden tags"
          />
          {(() => {
            const selectedInit = initiatieven?.find((i) => i.id === editInitiatiefId);
            if (!selectedInit?.funnel_enabled) return null;
            const labelStrategisch =
              selectedInit.score_strategisch_label || 'Strategisch belang';
            const labelPolitiek =
              selectedInit.score_politiek_label || 'Politiek belang';
            const labelPositie =
              selectedInit.score_positie_label || 'Positie / omgeving';
            return (
              <nldd-card background="tinted">
                <nldd-container gap="12" padding="12">
                  <nldd-title size="display-6"><h3>Funnel-afweging</h3></nldd-title>
                  <Select label="Aanpak" width="full" options={ENGAGEMENT_OPTIONS} value={editEngagementType} onChange={(e) => setEditEngagementType(e.target.value as EngagementType | '')} />
                  <nldd-container layout="grid" column-count={3} gap="8">
                    <ScoreSelect label={labelStrategisch} value={editScoreStrategisch} onChange={setEditScoreStrategisch} />
                    <ScoreSelect label={labelPolitiek} value={editScorePolitiek} onChange={setEditScorePolitiek} />
                    <ScoreSelect label={labelPositie} value={editScorePositie} onChange={setEditScorePositie} />
                  </nldd-container>
                </nldd-container>
              </nldd-card>
            );
          })()}
          {(() => {
            const linkedInit = initiatieven?.find((i) => i.id === editInitiatiefId);
            if (!linkedInit?.public_page_enabled) return null;
            const status = publicationStatus({
              publicVisible: editPublicVisible,
              publicTitle: editPublicTitle,
              column: stageKolommen.find((k) => k.slug === editStage),
            });
            return (
              <nldd-card background="tinted">
                <nldd-container gap="12" padding="12">
                  <nldd-container layout="row" gap="8" vertical-alignment="center">
                    <nldd-title size="display-6"><h3>Publicatie op /c/{linkedInit.slug}</h3></nldd-title>
                    <PublicVisibleSwitch
                      checked={editPublicVisible}
                      onChange={setEditPublicVisible}
                      disabled={publiekVast && !lead.public_visible}
                    />
                  </nldd-container>
                  {publiekVast && (
                    <nldd-text size="xs" color="secondary">
                      <p>
                        {casusGestart
                          ? 'Uit deze lead is een casus gestart. De publieke tekst is daarna niet meer te wijzigen.'
                          : 'Naar buiten brengen kan een bijdrager of eigenaar van het initiatief.'}
                        {lead.public_visible ? ' Van de pagina halen kan wel.' : ''}
                      </p>
                    </nldd-text>
                  )}
                  {editPublicVisible && !status.visible && (
                    <nldd-inline-dialog
                      variant="alert"
                      size="md"
                      text="Nog niet zichtbaar"
                      supporting-text={status.reason ?? undefined}
                    />
                  )}
                  <nldd-text size="xs" color="secondary">
                    <p>
                      Schrijf een externe titel en samenvatting. Alleen die tekst
                      verschijnt op de publieke pagina, nooit het interne titel- of
                      beschrijvingsveld.
                    </p>
                  </nldd-text>
                  <Input
                    label="Publieke titel"
                    type="text"
                    value={editPublicTitle}
                    disabled={publiekVast}
                    onChange={(e) => setEditPublicTitle(e.target.value)}
                    placeholder="Bijv. 'Pilot bij Gemeente Utrecht'"
                  />
                  <nldd-form-field label="Publieke samenvatting">
                    <PublicSummaryField value={editPublicSummary} onChange={setEditPublicSummary} disabled={publiekVast} />
                  </nldd-form-field>
                  <nldd-text size="xs" color="secondary">
                    <p>
                      Verschijnt alleen als de stage actief is (eerste gesprek, interne
                      check, follow-up of in the pocket) én "Publiek tonen" aan staat én
                      de titel ingevuld is.
                    </p>
                  </nldd-text>
                </nldd-container>
              </nldd-card>
            );
          })()}
        </nldd-container>
      </Modal>
      {stilzetten && (
        <LeadStilstandModal soort={stilzetten} naam={lead.title} al={false} onOpslaan={saveEdit} onClose={() => setStilzetten(null)} />
      )}
    </>
  );
}

/** A leading empty option: every funnel field may stay unset. */
const ENGAGEMENT_OPTIONS = [
  { value: '', label: '—' },
  ...(Object.keys(ENGAGEMENT_TYPE_LABELS) as EngagementType[]).map((k) => ({
    value: k,
    label: ENGAGEMENT_TYPE_LABELS[k],
  })),
];

const SCORE_OPTIONS = [
  { value: '', label: '—' },
  ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) })),
];

function ScoreSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | '';
  onChange: (value: number | '') => void;
}) {
  return (
    <Select
      label={label}
      width="full"
      options={SCORE_OPTIONS}
      value={String(value)}
      onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
    />
  );
}

/** Reads `checked` off an nldd-switch-field's `change` detail. */
function checkedValue(event: Event): boolean {
  return Boolean((event as CustomEvent<{ checked?: boolean }>).detail?.checked);
}

function PublicVisibleSwitch({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'change', useCallback((e: Event) => onChange(checkedValue(e)), [onChange]));

  return (
    <nldd-switch-field
      ref={ref}
      checked={orUndef(checked)}
      label="Publiek tonen"
      {...(disabled ? { disabled: true as const } : {})}
    />
  );
}

function PublicSummaryField({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));

  return (
    <nldd-multi-line-text-field
      ref={ref}
      value={value}
      placeholder="Korte tekst voor buitenstaanders. Geen interne details, geen namen van conflicten."
      rows={3}
      accessible-label="Publieke samenvatting"
      width="full"
      {...(disabled ? { disabled: true as const } : {})}
    />
  );
}
