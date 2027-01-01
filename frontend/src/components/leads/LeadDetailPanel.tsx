import { useCallback, useEffect, useState, useRef } from 'react';
import { AfterPaint } from '@/components/common/AfterPaint';
import { PersonName } from '@/components/people/PersonName';
import { PersonRow } from '@/components/people/PersonRow';
import { Modal } from '@/components/common/Modal';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Input } from '@/components/common/Input';
import { Select } from '@/components/common/Select';
import { ImageLightbox } from '@/components/common/ImageLightbox';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { eventValue, orUndef, useNlddEvent } from '@/components/nldd/events';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { RichTextEditor } from '@/components/common/RichTextEditor';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { LinkLeadNodeModal } from './LinkLeadNodeModal';
import { AddLeadContactModal } from './AddLeadContactModal';
import { StartCasusModal } from '@/components/casussen/StartCasusModal';
import { useNavigate } from 'react-router-dom';
import { initiatiefPath } from '@/utils/initiatiefRoutes';
import { LeadGitHubLinks } from './LeadGitHubLinks';
import { LeadUpdatesSection } from './LeadUpdatesSection';
import { MattermostChannelsSection } from '@/components/mattermost/MattermostChannelsSection';
import { Badge } from '@/components/common/Badge';
import { DetailSection } from '@/components/common/DetailSection';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { DetailModalFooter } from '@/components/common/DetailModalFooter';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import {
  useLead,
  useUpdateLead,
  useMoveLead,
  useDeleteLead,
  useCreateLeadActivity,
  useDeleteLeadActivity,
  useRemoveLeadContact,
  useUnlinkLeadNode,
  useDeleteLeadAttachment,
  useLeadTags,
  useAddTagToLead,
  useRemoveTagFromLead,
} from '@/hooks/useLeads';
import { useAuth } from '@/contexts/AuthContext';
import { usePeople, useCreatePerson } from '@/hooks/usePeople';
import { useInitiatief, useInitiatieven, useCreateInitiatief } from '@/hooks/useInitiatieven';
import { getLeadAttachmentDownloadUrl } from '@/api/leads';
import { isOverdue, formatDateLong, timeAgo } from '@/utils/dates';
import { regels } from '@/utils/regels';
import { kort } from '@/utils/tekst';
import {
  LeadStage,
  LEAD_STAGE_LABELS,
  LeadActivityType,
  LEAD_ACTIVITY_TYPE_LABELS,
  INITIATIEF_COLORS,
  LEAD_CONTACT_ROL_LABELS,
  CASUS_START_STAGE,
  ENGAGEMENT_TYPE_LABELS,
  formatFunctie,
} from '@/types';
import type { LeadUpdate, LeadActivityCreate, EngagementType, LeadAttachment, LeadContact } from '@/types';
import { leadColumnTagColor, stageTagColor, engagementTagColor } from './stageColors';
import { initiatiefTagColor } from '@/components/initiatieven/initiatiefColors';
import { NlddButton } from '@/components/nldd/NlddButton';
import { StilstandRegel } from '@/components/common/StilstandRegel';
import { isStilstand, type StilstandSoort } from '@/components/common/stilstand';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import type { LeadColumn, Stilstand } from '@/types';
import { LeadStilstandModal } from './LeadStilstandModal';
import { LeadStukken } from './LeadStukken';
import { useLeadAntwoord } from './useLeadAntwoord';
import { LeadNextAction } from './LeadNextAction';
import { useFormCheck } from '@/hooks/useFormCheck';
import { useAddToLead } from '@/hooks/useAddToLead';
import { useGlobalFileDropContext } from '@/hooks/useGlobalFileDropContext';

interface PublicationStatus {
  /** Will this lead actually appear on the public page right now? */
  visible: boolean;
  /** Human-readable reason when not visible. Null when visible. */
  reason: string | null;
}

function publicationStatus(args: {
  publicVisible: boolean;
  publicTitle: string | null;
  /** The column the lead is in, of its own initiatief. */
  column: LeadColumn | undefined;
}): PublicationStatus {
  if (!args.publicVisible) {
    return { visible: false, reason: 'Toggle "Publiek tonen" staat uit.' };
  }
  if (!args.publicTitle?.trim()) {
    return { visible: false, reason: 'Publieke titel is leeg.' };
  }
  // De backend toont een lead alleen als zijn kolom publiek is.
  if (!args.column?.is_public_visible) {
    return {
      visible: false,
      reason: `De kolom "${args.column?.name ?? 'onbekend'}" staat niet op de publieke pagina.`,
    };
  }
  return { visible: true, reason: null };
}

interface LeadDetailPanelProps {
  leadId: string | null;
  open: boolean;
  onClose: () => void;
}

/** nldd-icon names for each activity type. */
const ACTIVITY_ICONS: Record<LeadActivityType, string> = {
  [LeadActivityType.NOTE]: 'message-rectangle-text',
  [LeadActivityType.STAGE_CHANGE]: 'file-text',
  [LeadActivityType.MEETING]: 'person',
  [LeadActivityType.CALL]: 'at',
  [LeadActivityType.EMAIL]: 'envelope',
  [LeadActivityType.EVALUATIE]: 'file-text',
};

export function LeadDetailPanel({ leadId, open, onClose }: LeadDetailPanelProps) {
  const { data: lead, isLoading } = useLead(leadId);
  const { data: people } = usePeople();
  const { data: initiatieven } = useInitiatieven();
  const createInitiatief = useCreateInitiatief();
  const createPerson = useCreatePerson();

  const updateLead = useUpdateLead();
  const moveLead = useMoveLead();
  const deleteLead = useDeleteLead();
  const createActivity = useCreateLeadActivity();
  const deleteActivity = useDeleteLeadActivity();
  const { person } = useAuth();
  const removeContact = useRemoveLeadContact();
  const unlinkNode = useUnlinkLeadNode();
  const { addToLead, adding } = useAddToLead();
  const { isDragging, subscribeOpenDetail } = useGlobalFileDropContext();
  const dropLeadId = open ? lead?.id : undefined;
  const dropLeadTitle = lead?.title ?? '';
  useEffect(() => {
    if (!dropLeadId) return;
    return subscribeOpenDetail((files) => void addToLead({ id: dropLeadId, title: dropLeadTitle }, files));
  }, [dropLeadId, dropLeadTitle, subscribeOpenDetail, addToLead]);
  const deleteAttachment = useDeleteLeadAttachment();
  const { data: leadTags } = useLeadTags(leadId);
  const addTagToLead = useAddTagToLead();
  const removeTagFromLead = useRemoveTagFromLead();

  const [editing, setEditing] = useState(false);
  const [editingAction, setEditingAction] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editOrganization, setEditOrganization] = useState('');
  const [editStage, setEditStage] = useState<string>(LeadStage.VERKENNEN);
  const [editAssignee, setEditAssignee] = useState('');
  const [editNextAction, setEditNextAction] = useState('');
  const [editNextActionDate, setEditNextActionDate] = useState('');
  const [editInitiatiefId, setEditInitiatiefId] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editEngagementType, setEditEngagementType] = useState<EngagementType | ''>('');
  const [editScoreStrategisch, setEditScoreStrategisch] = useState<number | ''>('');
  const [editScorePolitiek, setEditScorePolitiek] = useState<number | ''>('');
  const [editScorePositie, setEditScorePositie] = useState<number | ''>('');
  const [editPublicVisible, setEditPublicVisible] = useState(false);
  const [editPublicTitle, setEditPublicTitle] = useState('');
  const [editPublicSummary, setEditPublicSummary] = useState('');

  // Activity form
  const [activityContent, setActivityContent] = useState('');
  const [activityType, setActivityType] = useState<LeadActivityType>(LeadActivityType.NOTE);
  const [activityUitkomst, setActivityUitkomst] = useState('');
  const [activityVervolgacties, setActivityVervolgacties] = useState('');

  // Contact add form
  const [showAddContact, setShowAddContact] = useState(false);
  const [showStartCasus, setShowStartCasus] = useState(false);
  const navigate = useNavigate();
  // Na "Casus starten" gaat het werk verder op de casus. De lead blijft
  // bewerkbaar, maar blijft in zijn kolom en bij zijn initiatief, zijn
  // publieke tekst ligt vast, en hij is niet te verwijderen zolang de casus
  // bestaat (de backend weigert dat ook).
  const casusGestart = !!lead?.casus_id;
  // Alleen bij een initiatief dat met casussen werkt (de schakelaar in de
  // instellingen); de backend weigert het anders ook.
  const casussenAan = !!initiatieven?.find((i) => i.id === lead?.initiatief_id)?.casussen_enabled;
  // Starten vraagt bijdrager of eigenaar van het initiatief.
  const { data: leadInitiatief } = useInitiatief(lead?.initiatief_id ?? undefined);
  // Bewerken mag iedereen die de lead ziet. Verwijderen, naar een ander initiatief en
  // naar buiten kan een kijker niet; de backend weigert het ook.
  const isKijker = leadInitiatief?.access_level === 'viewer';
  const publiekVast = casusGestart || isKijker;
  const magStarten = leadInitiatief?.access_level === 'eigenaar' || leadInitiatief?.access_level === 'contributor';
  const kanCasusStarten = !!lead && !casusGestart && casussenAan && magStarten && lead.stage === CASUS_START_STAGE;
  const gaNaarCasus = () => {
    if (!lead?.casus_id) return;
    onClose();
    if (lead.initiatief_id) {
      navigate(`${initiatiefPath(lead.initiatief_id, 'casussen')}?casus=${lead.casus_id}`);
    }
  };

  // Naar Koelkast of Afgewezen vraagt eerst wie en waarom; dan pas opslaan.
  const [stilzetten, setStilzetten] = useState<StilstandSoort | null>(null);
  const { columns: stageKolommen } = useLeadColumns(editInitiatiefId || undefined);
  // De naam en kleur die het initiatief de kolom van de lead gaf.
  const { columns: leadKolommen } = useLeadColumns(lead?.initiatief_id ?? undefined);
  const leadKolom = leadKolommen.find((k) => k.slug === lead?.stage);
  const editCasussenAan = !!initiatieven?.find((i) => i.id === editInitiatiefId)?.casussen_enabled;

  // Een antwoord op het weekbericht: de link opent de lead en doet wat je koos.
  useLeadAntwoord(open ? lead : undefined, setStilzetten);

  // Node link modal
  const [showLinkNode, setShowLinkNode] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<{ src: string; alt: string } | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [activityToDelete, setActivityToDelete] = useState<string | null>(null);

  const { errors, check } = useFormCheck({ title: !editTitle.trim() && 'Een titel moet ingevuld zijn.' }, open && editing);

  if (!open) return null;

  const startEditing = () => {
    if (!lead) return;
    setEditTitle(lead.title);
    setEditDescription(lead.description ?? '');
    setEditOrganization(lead.organization ?? '');
    setEditStage(lead.stage);
    setEditAssignee(lead.assignee_id ?? '');
    setEditNextAction(lead.next_action ?? '');
    setEditNextActionDate(lead.next_action_date ?? '');
    setEditInitiatiefId(lead.initiatief_id ?? '');
    setEditTags((leadTags ?? []).map((lt) => lt.tag.name).join(', '));
    setEditEngagementType(lead.engagement_type ?? '');
    setEditScoreStrategisch(lead.score_strategisch ?? '');
    setEditScorePolitiek(lead.score_politiek ?? '');
    setEditScorePositie(lead.score_positie ?? '');
    setEditPublicVisible(lead.public_visible);
    setEditPublicTitle(lead.public_title ?? '');
    setEditPublicSummary(lead.public_summary ?? '');
    setEditingAction(false);
    setEditing(true);
  };

  const saveEdit = async (stilstand?: Stilstand) => {
    if (!lead || !check()) return;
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
          const currentTagNames = (leadTags ?? []).map((lt) => lt.tag.name);
          const toRemove = (leadTags ?? []).filter((lt) => !tagList.includes(lt.tag.name));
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
          setEditing(false);
        },
      },
    );
  };

  const handleDelete = () => {
    if (!lead) return;
    setShowDeleteConfirm(true);
  };

  const isActivityEmpty = (() => {
    if (!activityContent) return true;
    try {
      const doc = JSON.parse(activityContent);
      if (doc?.type !== 'doc') return !activityContent.trim();
      const hasContent = doc.content?.some((node: { type: string; content?: unknown[] }) =>
        node.content && node.content.length > 0,
      );
      return !hasContent;
    } catch {
      return !activityContent.trim();
    }
  })();

  const handleAddActivity = () => {
    if (!lead || isActivityEmpty) return;
    const data: LeadActivityCreate = {
      content: activityContent,
      activity_type: activityType,
      uitkomst:
        activityType === LeadActivityType.EVALUATIE
          ? activityUitkomst.trim() || null
          : null,
      vervolgacties:
        activityType === LeadActivityType.EVALUATIE
          ? activityVervolgacties.trim() || null
          : null,
    };
    createActivity.mutate(
      { leadId: lead.id, data },
      {
        onSuccess: () => {
          setActivityContent('');
          setActivityType(LeadActivityType.NOTE);
          setActivityUitkomst('');
          setActivityVervolgacties('');
        },
      },
    );
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!lead || !e.target.files) return;
    void addToLead(lead, Array.from(e.target.files));
    e.target.value = '';
  };

  const overdue = lead?.next_action_date && isOverdue(lead.next_action_date);

  return (
    <>
    <Modal
      form={editing || editingAction}
      onLeaveForm={() => {
        setEditing(false);
        setEditingAction(false);
      }}
      open={open}
      onClose={onClose}
      title={isLoading ? 'Laden...' : lead?.title ?? 'Lead niet gevonden'}
      size="lg"
      entityLabel="Lead"
      placement="right"
      largeTitle={!editing}
      titleTags={
        lead && !editing ? (
          <>
            <nldd-tag
              text={leadKolom?.name ?? LEAD_STAGE_LABELS[lead.stage] ?? lead.stage}
              color={leadKolom ? leadColumnTagColor(leadKolom.color) : stageTagColor(lead.stage)}
              size="sm"
            />
            {lead.next_action_date && (
              <nldd-tag
                icon="calendar"
                text={formatDateLong(lead.next_action_date)}
                color={overdue ? 'critical' : 'neutral'}
                size="sm"
              />
            )}
          </>
        ) : undefined
      }
      footer={
        // In the footer, because that is in view wherever the lead is scrolled.
        isDragging || adding ? (
          <nldd-container grow width="0">
            <nldd-banner
              variant="neutral"
              icon="upload"
              size="sm"
              text={adding ? 'Wordt toegevoegd aan deze lead...' : 'Laat los om toe te voegen aan deze lead'}
            />
          </nldd-container>
        ) : editing ? (
          <nldd-container layout="row" gap="8">
            <NlddButton variant="neutral-transparent" onClick={() => setEditing(false)} text="Annuleer" />
            <nldd-spacer direction="horizontal" size="flexible" />
            <NlddButton onClick={() => void saveEdit().catch(() => undefined)} loading={updateLead.isPending} text="Bewaar" />
          </nldd-container>
        ) : (
          <DetailModalFooter
            onDelete={publiekVast ? undefined : handleDelete}
            disabled={!lead}
            actions={
              <>
                {casusGestart ? (
                  <>
                    <NlddButton variant="primary" endIcon="arrow-right" onClick={gaNaarCasus} disabled={!lead?.initiatief_id} text="Naar de casus" />
                    <NlddButton variant="secondary" startIcon="pencil" onClick={startEditing} disabled={!lead} text="Bewerken" />
                  </>
                ) : (
                  <>
                    {kanCasusStarten && (
                      <NlddButton variant="primary" startIcon="sparkles" onClick={() => setShowStartCasus(true)} text="Casus starten" />
                    )}
                    <NlddButton variant="secondary" startIcon="pencil" onClick={startEditing} disabled={!lead} text="Bewerken" />
                    {lead && lead.stage !== 'afgewezen' && (
                      <NlddButton variant="neutral-transparent" onClick={() => setStilzetten('afgewezen')} text="Lead sluiten" />
                    )}
                  </>
                )}
              </>
            }
          />
        )
      }
    >
      {isLoading ? (
        <LoadingSpinner padding="32" />
      ) : !lead ? (
        <nldd-container horizontal-alignment="center" padding="32">
          <nldd-text size="sm" color="secondary"><p>Lead niet gevonden.</p></nldd-text>
        </nldd-container>
      ) : editing ? (
        /* Edit mode */
        <nldd-container gap="16">
          <Input label="Titel" type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required error={errors.title} />
          <nldd-container layout="grid" column-count={2} sm-column-count={1} gap="16">
            <CreatableSelect
              label="Stage"
              value={editStage}
              disabled={casusGestart}
              onChange={(v) => setEditStage(v as LeadStage)}
              options={stageKolommen
                // Done volgt uit de casus; zelf kiezen kan niet.
                .filter((k) => k.slug !== LeadStage.DONE || editStage === k.slug || !editCasussenAan)
                .map((k) => ({ value: k.slug, label: k.name }))}
              placeholder="Selecteer stage..."
              searchable={false}
              required
            />
            <CreatableSelect
              label="Toegewezen aan"
              value={editAssignee}
              onChange={setEditAssignee}
              options={[
                { value: '', label: 'Niet toegewezen' },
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
          <Input label="Volgende actie" type="text" value={editNextAction} onChange={(e) => setEditNextAction(e.target.value)} />
          <Input label="Actiedatum" type="date" value={editNextActionDate} onChange={(e) => setEditNextActionDate(e.target.value)} />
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
                  <Select label="Engagement type" width="full" options={ENGAGEMENT_OPTIONS} value={editEngagementType} onChange={(e) => setEditEngagementType(e.target.value as EngagementType | '')} />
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
          <RichTextFormField
            label="Beschrijving"
            value={editDescription}
            onChange={setEditDescription}
            rows={5}
          />
        </nldd-container>
      ) : (
        /* View mode */
        <nldd-container gap="20">
          {casusGestart && (
            <nldd-container layout="row" gap="8" vertical-alignment="center">
              <Badge color="groen">Casus gestart</Badge>
              <nldd-text size="sm" color="secondary">
                <p>
                  Uit deze lead is een casus gestart; het werk gaat verder op de casus. De lead kun je nog aanpassen, maar
                  zijn kolom volgt de casus op de RegelReis, hij blijft bij dit initiatief, en de publieke tekst ligt vast.
                </p>
              </nldd-text>
            </nldd-container>
          )}
          {/* Koelkast of afgewezen: wiens keuze en waarom. Met een casus pas je
              dat daar aan. */}
          {isStilstand(lead.stage) && (
            <nldd-container gap="4">
              <StilstandRegel
                soort={lead.stage}
                door={lead.stilstand_door}
                reden={lead.stilstand_reden}
                verwachtTerug={lead.stilstand_verwacht_terug}
                uitkomst={lead.uitkomst}
              />
              {!casusGestart && (
                <nldd-container layout="row">
                  <NlddButton
                    variant="neutral-transparent"
                    size="sm"
                    startIcon="pencil"
                    text="Toelichting aanpassen"
                    onClick={() => isStilstand(lead.stage) && setStilzetten(lead.stage)}
                  />
                </nldd-container>
              )}
            </nldd-container>
          )}

          <LeadNextAction lead={lead} editing={editingAction} onEditingChange={setEditingAction} />

          {/* Description */}
          {lead.description && (
            <DetailSection title="Beschrijving">
              <RichTextDisplay content={lead.description} />
            </DetailSection>
          )}

          {/* Metadata */}
          <DetailMetadataGrid
            items={[
              {
                label: 'Organisatie',
                value: lead.organisatie_eenheid?.naam ?? lead.organization,
              },
              {
                label: 'Toegewezen aan',
                value: lead.assignee ? (
                  <PersonName id={lead.assignee.id} naam={lead.assignee.naam} size="sm" />
                ) : (
                  <nldd-text size="sm" color="secondary"><p>Niet toegewezen</p></nldd-text>
                ),
              },
              {
                label: 'Binnengebracht door',
                value: lead.brought_by && <PersonName id={lead.brought_by.id} naam={lead.brought_by.naam} size="sm" />,
              },
              {
                label: 'Initiatief',
                value: lead.initiatief ? (
                  <nldd-tag
                    text={lead.initiatief.naam}
                    color={initiatiefTagColor(lead.initiatief.kleur)}
                    size="sm"
                  />
                ) : undefined,
              },
              {
                label: 'Aangemaakt',
                value: formatDateLong(lead.created_at),
              },
            ]}
          />

          {/* Funnel-afweging (only when initiatief has funnel_enabled) */}
          {(() => {
            const linkedInit = initiatieven?.find(
              (i) => i.id === lead.initiatief_id,
            );
            if (!linkedInit?.funnel_enabled) return null;
            const hasAny =
              lead.engagement_type ||
              lead.score_strategisch != null ||
              lead.score_politiek != null ||
              lead.score_positie != null;
            if (!hasAny) return null;
            const labels = [
              [linkedInit.score_strategisch_label || 'Strategisch belang', lead.score_strategisch],
              [linkedInit.score_politiek_label || 'Politiek belang', lead.score_politiek],
              [linkedInit.score_positie_label || 'Positie / omgeving', lead.score_positie],
            ] as const;
            return (
              <DetailSection title="Funnel-afweging">
                <nldd-container gap="8">
                  {lead.engagement_type && (
                    <nldd-container layout="row" gap="6" vertical-alignment="center">
                      <nldd-text size="sm" color="secondary"><p>Engagement:</p></nldd-text>
                      <nldd-tag
                        text={ENGAGEMENT_TYPE_LABELS[lead.engagement_type]}
                        color={engagementTagColor(lead.engagement_type)}
                        size="sm"
                      />
                    </nldd-container>
                  )}
                  <nldd-container layout="grid" column-count={3} gap="8">
                    {labels.map(([label, value], idx) => (
                      <nldd-container key={idx} gap="2">
                        <nldd-text size="xs" color="secondary"><p>{label}</p></nldd-text>
                        <nldd-text size="sm" weight="medium">
                          <p>{value != null ? `${value}/5` : '—'}</p>
                        </nldd-text>
                      </nldd-container>
                    ))}
                  </nldd-container>
                </nldd-container>
              </DetailSection>
            );
          })()}

          {/* Publicatie-status */}
          {(() => {
            const linkedInit = initiatieven?.find(
              (i) => i.id === lead.initiatief_id,
            );
            if (!linkedInit?.public_page_enabled) return null;
            if (!lead.public_visible && !lead.public_title) return null;
            const status = publicationStatus({
              publicVisible: lead.public_visible,
              publicTitle: lead.public_title,
              column: leadKolom,
            });
            return (
              <DetailSection title="Publicatie">
                <nldd-container gap="8">
                  <nldd-container layout="wrap" gap="8" vertical-alignment="center">
                    {status.visible ? (
                      <nldd-link
                        href={`/c/${linkedInit.slug}`}
                        target="_blank"
                        size="sm"
                        end-icon="external-link"
                        text={`Zichtbaar op /c/${linkedInit.slug}`}
                      />
                    ) : (
                      <Badge color="coolgray">Niet zichtbaar</Badge>
                    )}
                  </nldd-container>
                  {!status.visible && status.reason && (
                    <nldd-text size="xs" color="secondary">
                      <p>{status.reason}</p>
                    </nldd-text>
                  )}
                  {lead.public_title && (
                    <nldd-container layout="row" gap="4">
                      <nldd-text size="sm" color="secondary"><p>Publieke titel:</p></nldd-text>
                      <nldd-text size="sm" weight="medium"><p>{lead.public_title}</p></nldd-text>
                    </nldd-container>
                  )}
                  {lead.public_summary && (
                    <nldd-text size="sm" color="secondary"><p>{regels(lead.public_summary)}</p></nldd-text>
                  )}
                </nldd-container>
              </DetailSection>
            );
          })()}

          <AfterPaint>
            <LeadUpdatesSection leadId={lead.id} publiekVast={publiekVast} />

            <LeadStukken leadId={lead.id} />

            {/* Tags */}
            {(leadTags ?? []).length > 0 && (
              <DetailSection title="Tags">
                <nldd-container layout="wrap" gap="6">
                  {(leadTags ?? []).map((lt) => (
                    <Badge key={lt.id} color="coolgray">{lt.tag.name}</Badge>
                  ))}
                </nldd-container>
              </DetailSection>
            )}

            {/* Bijlagen */}
            <DetailSection
              title="Bijlagen"
              count={lead.attachments.length}
              action={
                <>
                  <NlddButton variant="neutral-transparent" size="sm" startIcon="upload" onClick={() => fileInputRef.current?.click()} text="Uploaden" />
                  <input
                    type="file"
                    multiple
                    hidden
                    ref={fileInputRef}
                    onChange={handleFileUpload}
                  />
                </>
              }
            >
              {lead.attachments.length > 0 ? (
                <nldd-list appearance="simple" dividers="never" accessible-label="Bijlagen">
                  {lead.attachments.map((att) => (
                    <AttachmentRow
                      key={att.id}
                      attachment={att}
                      downloadUrl={getLeadAttachmentDownloadUrl(lead.id, att.id)}
                      onDelete={() => deleteAttachment.mutate({ leadId: lead.id, attachmentId: att.id })}
                      onZoom={(src, alt) => setLightboxSrc({ src, alt })}
                    />
                  ))}
                </nldd-list>
              ) : (
                <nldd-text size="sm" color="secondary"><p>Geen bijlagen</p></nldd-text>
              )}
            </DetailSection>

            <LeadGitHubLinks leadId={lead.id} links={lead.github_links ?? []} />

            {/* Externe contactpersonen */}
            <DetailSection
              title="Externe contactpersonen"
              count={lead.contacts.length}
              action={
                <NlddButton variant="neutral-transparent" size="sm" startIcon="plus" onClick={() => setShowAddContact(true)} text="Toevoegen" />
              }
            >
              {lead.contacts.length > 0 ? (
                <nldd-list appearance="simple" dividers="never" accessible-label="Externe contactpersonen">
                  {lead.contacts.map((contact) => (
                    <ContactRow
                      key={contact.id}
                      contact={contact}
                      rolLabel={LEAD_CONTACT_ROL_LABELS[contact.rol] ?? contact.rol}
                      onRemove={() => removeContact.mutate({ leadId: lead.id, contactId: contact.id })}
                    />
                  ))}
                </nldd-list>
              ) : (
                <nldd-text size="sm" color="secondary"><p>Geen externe contactpersonen</p></nldd-text>
              )}

              <AddLeadContactModal
                leadId={showAddContact ? lead.id : null}
                onClose={() => setShowAddContact(false)}
              />
            </DetailSection>

            {/* Gelinkte nodes */}
            <DetailSection
              title="Gelinkte nodes"
              count={lead.linked_nodes.length}
              action={
                <NlddButton variant="neutral-transparent" size="sm" startIcon="plus" onClick={() => setShowLinkNode(true)} text="Koppelen" />
              }
            >
              {lead.linked_nodes.length > 0 ? (
                <nldd-list appearance="simple" dividers="never" accessible-label="Gelinkte nodes">
                  {lead.linked_nodes.map((ln) => (
                    <LinkedNodeRow
                      key={ln.id}
                      title={ln.node_title}
                      nodeType={ln.node_type}
                      onUnlink={() => unlinkNode.mutate({ leadId: lead.id, linkId: ln.id })}
                    />
                  ))}
                </nldd-list>
              ) : (
                <nldd-text size="sm" color="secondary"><p>Geen gelinkte nodes</p></nldd-text>
              )}
            </DetailSection>

            {/* Activiteiten */}
            <DetailSection
              title="Activiteiten"
              count={lead.activities.length}
            >
              {/* Add activity form */}
              <nldd-container gap="8" padding-bottom="16">
                <RichTextEditor
                  value={activityContent}
                  onChange={setActivityContent}
                  placeholder="Voeg een notitie of activiteit toe... Gebruik @ voor personen, # voor nodes/taken"
                  rows={2}
                />
                {activityType === LeadActivityType.EVALUATIE && (
                  <nldd-container layout="grid" column-count={2} sm-column-count={1} gap="8">
                    <ActivityTextArea
                      value={activityUitkomst}
                      onChange={setActivityUitkomst}
                      placeholder="Uitkomst van de evaluatie..."
                      accessibleLabel="Uitkomst van de evaluatie"
                    />
                    <ActivityTextArea
                      value={activityVervolgacties}
                      onChange={setActivityVervolgacties}
                      placeholder="Vervolgacties / wat moet er nu gebeuren..."
                      accessibleLabel="Vervolgacties"
                    />
                  </nldd-container>
                )}
                <nldd-container layout="row" gap="8" vertical-alignment="center">
                  <nldd-container width="fit-content" min-width="144px">
                    <CreatableSelect
                      value={activityType}
                      onChange={(v) => setActivityType(v as LeadActivityType)}
                      options={Object.entries(LEAD_ACTIVITY_TYPE_LABELS)
                        .filter(([value]) => value !== LeadActivityType.STAGE_CHANGE)
                        .map(([value, label]) => ({ value, label }))}
                      placeholder="Type..."
                      searchable={false}
                      required
                    />
                  </nldd-container>
                  <NlddButton
                    size="sm"
                    onClick={handleAddActivity}
                    disabled={isActivityEmpty}
                    loading={createActivity.isPending}
                    text="Voeg toe"
                  />
                </nldd-container>
              </nldd-container>

              {/* Activity list */}
              {lead.activities.length > 0 ? (
                <nldd-container gap="12">
                  {[...lead.activities].reverse().map((activity) => {
                    const canDelete =
                      !!person &&
                      (person.is_admin ||
                        (person.id !== null && activity.author_id === person.id));
                    return (
                    <nldd-container key={activity.id} layout="row" gap="10" vertical-alignment="top">
                      <nldd-icon icon={ACTIVITY_ICONS[activity.activity_type]} size="24" color="secondary" aria-hidden="true" />
                      <nldd-container gap="2" grow width="0">
                        <nldd-container layout="row" gap="8" vertical-alignment="center">
                          {activity.author_naam && (
                            <PersonName id={activity.author_id} naam={activity.author_naam} size="xs" />
                          )}
                          <Badge color="coolgray">
                            {LEAD_ACTIVITY_TYPE_LABELS[activity.activity_type]}
                          </Badge>
                          {activity.metadata_?.source === 'mattermost' && (
                            (() => {
                              const permalink = activity.metadata_?.mm_permalink;
                              return typeof permalink === 'string' ? (
                                <nldd-link href={permalink} target="_blank" size="xs" text="via Mattermost" title="Open in Mattermost" />
                              ) : (
                                <nldd-tag text="via Mattermost" color="lintblauw" size="sm" />
                              );
                            })()
                          )}
                          <nldd-text size="xs" color="secondary"><p>{timeAgo(activity.created_at)}</p></nldd-text>
                          {canDelete && (
                            <>
                              <nldd-spacer direction="horizontal" size="flexible" />
                              <NlddIconButton
                                icon="trash"
                                accessibleLabel="Activiteit verwijderen"
                                variant="neutral-transparent"
                                size="sm"
                                onClick={() => setActivityToDelete(activity.id)}
                              />
                            </>
                          )}
                        </nldd-container>
                        <RichTextDisplay content={activity.content} fallback="" />
                        {(activity.uitkomst || activity.vervolgacties) && (
                          <nldd-container layout="grid" column-count={2} sm-column-count={1} gap="8" padding-top="6">
                            {activity.uitkomst && (
                              <nldd-card background="tinted">
                                <nldd-container gap="2" padding="8">
                                  <nldd-text size="xs" weight="medium" color="success">
                                    <p>Uitkomst</p>
                                  </nldd-text>
                                  <nldd-text size="xs"><p>{regels(activity.uitkomst)}</p></nldd-text>
                                </nldd-container>
                              </nldd-card>
                            )}
                            {activity.vervolgacties && (
                              <nldd-card background="tinted">
                                <nldd-container gap="2" padding="8">
                                  <nldd-text size="xs" weight="medium" color="warning">
                                    <p>Vervolgacties</p>
                                  </nldd-text>
                                  <nldd-text size="xs"><p>{regels(activity.vervolgacties)}</p></nldd-text>
                                </nldd-container>
                              </nldd-card>
                            )}
                          </nldd-container>
                        )}
                      </nldd-container>
                    </nldd-container>
                    );
                  })}
                </nldd-container>
              ) : (
                <nldd-text size="sm" color="secondary"><p>Nog geen activiteiten</p></nldd-text>
              )}
            </DetailSection>

            {/* Mattermost-kanalen. Na de start van een casus hangt het
                kanaal aan de casus, en een nieuw kanaal hoort daar ook. */}
            {casusGestart ? (
              <DetailSection title="Mattermost">
                <nldd-text size="sm" color="secondary">
                  <p>Het kanaal van deze lead is meegegaan naar de casus. Koppel kanalen daar.</p>
                </nldd-text>
              </DetailSection>
            ) : (
              <MattermostChannelsSection scope={{ type: 'lead', id: lead.id }} />
            )}
          </AfterPaint>
        </nldd-container>
      )}
    </Modal>

    {/* Only ever opened from inside the open Modal, so its top-layer window
        stacks above the Modal's. */}
    {lightboxSrc && (
      <ImageLightbox
        src={lightboxSrc.src}
        alt={lightboxSrc.alt}
        onClose={() => setLightboxSrc(null)}
      />
    )}
    <ConfirmDialog
      open={showDeleteConfirm}
      onClose={() => setShowDeleteConfirm(false)}
      onConfirm={() => {
        if (lead) deleteLead.mutate(lead.id, { onSuccess: onClose });
        setShowDeleteConfirm(false);
      }}
      title="Lead verwijderen"
      confirmLabel="Verwijder lead"
      cancelLabel="Behoud lead"
      variant="danger"
    >
      Weet je zeker dat je deze lead wilt verwijderen?
    </ConfirmDialog>
    <ConfirmDialog
      open={activityToDelete !== null}
      onClose={() => setActivityToDelete(null)}
      onConfirm={() => {
        if (lead && activityToDelete) {
          deleteActivity.mutate({ leadId: lead.id, activityId: activityToDelete });
        }
        setActivityToDelete(null);
      }}
      title="Activiteit verwijderen"
      confirmLabel="Verwijder activiteit"
      cancelLabel="Behoud activiteit"
      variant="danger"
    >
      Weet je zeker dat je deze activiteit wilt verwijderen? Deze actie kan niet ongedaan worden gemaakt.
    </ConfirmDialog>
    {stilzetten && lead && (
      <LeadStilstandModal
        soort={stilzetten}
        naam={lead.title}
        al={lead.stage === stilzetten}
        begin={
          lead.stage === stilzetten
            ? {
                reden: lead.stilstand_reden ?? undefined,
                door: lead.stilstand_door ?? undefined,
                verwacht_terug: lead.stilstand_verwacht_terug,
                uitkomst: lead.uitkomst ?? undefined,
              }
            : undefined
        }
        onOpslaan={(stilstand) =>
          editing
            ? saveEdit(stilstand)
            : lead.stage === stilzetten
              ? updateLead.mutateAsync({ id: lead.id, data: { stilstand } })
              : moveLead.mutateAsync({ id: lead.id, stage: stilzetten, stilstand })
        }
        onClose={() => setStilzetten(null)}
      />
    )}
    <StartCasusModal
      lead={showStartCasus && lead ? lead : null}
      onClose={() => setShowStartCasus(false)}
    />
    {showLinkNode && lead && (
      <LinkLeadNodeModal
        leadId={lead.id}
        onClose={() => setShowLinkNode(false)}
      />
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

interface ActivityTextAreaProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  accessibleLabel: string;
}

function ActivityTextArea({ value, onChange, placeholder, accessibleLabel }: ActivityTextAreaProps) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));

  return (
    <nldd-multi-line-text-field
      ref={ref}
      value={value}
      placeholder={placeholder}
      rows={2}
      accessible-label={accessibleLabel}
      width="full"
    />
  );
}

interface AttachmentRowProps {
  attachment: LeadAttachment;
  downloadUrl: string;
  onDelete: () => void;
  onZoom: (src: string, alt: string) => void;
}

function AttachmentRow({ attachment: att, downloadUrl, onDelete, onZoom }: AttachmentRowProps) {
  const isImage = att.soort === 'file' && att.bestand_beschikbaar && att.content_type?.startsWith('image/');

  return (
    <nldd-list-item>
      <nldd-cell width="full">
        <nldd-container width="full" gap="8" padding-inline="4">
          <nldd-container layout="row" gap="8" vertical-alignment="center">
            <nldd-icon icon={att.soort === 'link' ? 'external-link' : 'paperclip'} size="16" aria-hidden="true" />
            {att.soort === 'link' && att.url ? (
              <nldd-container grow width="0" title={att.url}>
                <nldd-text size="sm">
                  <p><nldd-link href={att.url} target="_blank" text={kort(att.bestandsnaam ?? att.url, 80)} /></p>
                </nldd-text>
              </nldd-container>
            ) : (
              <nldd-container grow width="0">
                <nldd-text size="sm"><p>{att.bestandsnaam ?? '(naamloos)'}</p></nldd-text>
              </nldd-container>
            )}
            {att.source === 'mattermost' && (
              <nldd-tag text="via mm" color="neutral" size="sm" />
            )}
            {att.soort === 'file' && !att.bestand_beschikbaar ? (
              <nldd-text size="xs" color="critical"><p>Bestand niet beschikbaar</p></nldd-text>
            ) : att.soort === 'file' ? (
              <>
                <nldd-text size="xs" color="secondary"><p>{Math.round((att.bestandsgrootte ?? 0) / 1024)} KB</p></nldd-text>
                <NlddIconButton
                  icon="download"
                  accessibleLabel="Downloaden"
                  variant="neutral-transparent"
                  size="sm"
                  onClick={() => window.open(downloadUrl, '_blank')}
                />
              </>
            ) : null}
            <NlddIconButton
              icon="close"
              accessibleLabel="Verwijderen"
              variant="neutral-transparent"
              size="sm"
              onClick={onDelete}
            />
          </nldd-container>
          {isImage && (
            <VergrootKnop src={downloadUrl} naam={att.bestandsnaam ?? 'bijlage'} onClick={() => onZoom(downloadUrl, att.bestandsnaam ?? 'bijlage')} />
          )}
        </nldd-container>
      </nldd-cell>
    </nldd-list-item>
  );
}

/** Een afbeelding als bijlage: klik en hij opent groot. */
function VergrootKnop({ src, naam, onClick }: { src: string; naam: string; onClick: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onClick);
  return (
    <nldd-container width="256px">
      <nldd-card ref={ref} button accessible-label={`${naam} vergroten`}>
        {/* Een vaste 4:3-doos: nldd-image heeft geen maximale hoogte, en een
            staande scan zou anders het hele paneel vullen. */}
        <nldd-image src={src} alt="" width="full" aspect-ratio="4/3" object-fit="contain" shape="rectangle" />
      </nldd-card>
    </nldd-container>
  );
}

interface ContactRowProps {
  contact: LeadContact;
  rolLabel: string;
  onRemove: () => void;
}

// Expertise is free text, and a tag never shrinks below its full label. As a
// tag beside the name it could take the whole row on a phone and leave the
// name zero wide, one letter per line. As the name's second line it wraps.
function ContactRow({ contact, rolLabel, onRemove }: ContactRowProps) {
  return (
    <PersonRow
      person={{ id: contact.person_id, naam: contact.person_naam, functie: contact.person_functie ?? undefined }}
      details={[contact.person_expertise]}
      status={<nldd-tag text={rolLabel} color="neutral" size="sm" />}
    >
      <nldd-cell>
        <NlddIconButton icon="trash" accessibleLabel="Verwijderen" variant="neutral-transparent" size="sm" onClick={onRemove} />
      </nldd-cell>
    </PersonRow>
  );
}

interface LinkedNodeRowProps {
  title: string;
  nodeType: string;
  onUnlink: () => void;
}

function LinkedNodeRow({ title, nodeType, onUnlink }: LinkedNodeRowProps) {
  return (
    <nldd-list-item>
      <nldd-icon-cell icon="link" size="16" />
      <nldd-text-cell text={title} width="full" />
      <nldd-cell>
        <nldd-tag text={nodeType} color="neutral" size="sm" />
      </nldd-cell>
      <nldd-cell>
        <NlddIconButton icon="close" accessibleLabel="Ontkoppelen" variant="neutral-transparent" size="sm" onClick={onUnlink} />
      </nldd-cell>
    </nldd-list-item>
  );
}
