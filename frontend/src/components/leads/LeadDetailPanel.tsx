import { useEffect, useRef, useState } from 'react';
import { DingLink } from '@/components/common/DingLink';
import { AfterPaint } from '@/components/common/AfterPaint';
import { PersonName } from '@/components/people/PersonName';
import { PersonRow } from '@/components/people/PersonRow';
import { BestandKiezer, Bijlagen } from '@/components/common/Bijlagen';
import { DetailVenster } from '@/components/common/DetailVenster';
import { DatumVeld, Eigenschap, Eigenschappen, KeuzeVeld, PersoonVeld, RegelVeld, TekstVeld } from '@/components/common/DetailVelden';
import { NlddActionText } from '@/components/nldd/NlddLink';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useInitiatiefPersonOptions } from '@/hooks/useInitiatiefPersonOptions';
import { LeadBewerken } from './LeadBewerken';
import { publicationStatus } from './publicationStatus';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { LinkLeadNodeModal } from './LinkLeadNodeModal';
import { AddLeadContactModal } from './AddLeadContactModal';
import { StartCasusModal } from '@/components/casussen/StartCasusModal';
import { useGaNaar } from '@/hooks/useOpenDing';
import { casusPath } from '@/utils/initiatiefRoutes';
import { LeadGitHubLinks } from './LeadGitHubLinks';
import { LaatsteGebeurtenis, LeadTijdlijn } from './LeadTijdlijn';
import { MattermostChannelsSection } from '@/components/mattermost/MattermostChannelsSection';
import { Badge } from '@/components/common/Badge';
import { DetailSection } from '@/components/common/DetailSection';
import {
  useLead,
  useUpdateLead,
  useMoveLead,
  useDeleteLead,
  useRemoveLeadContact,
  useUnlinkLeadNode,
  useDeleteLeadAttachment,
  useLeadTags,
} from '@/hooks/useLeads';
import { useInitiatief, useInitiatieven } from '@/hooks/useInitiatieven';
import { getLeadAttachmentDownloadUrl } from '@/api/leads';
import { isOverdue } from '@/utils/dates';
import { regels } from '@/utils/regels';
import {
  LeadStage,
  LEAD_STAGE_LABELS,
  NODE_TYPE_LABELS,
  type NodeType,
  LEAD_CONTACT_ROL_LABELS,
  CASUS_START_STAGE,
  ENGAGEMENT_TYPE_LABELS,
} from '@/types';
import type { LeadUpdate, LeadContact } from '@/types';
import { engagementTagColor } from './stageColors';
import { NlddButton } from '@/components/nldd/NlddButton';
import { StilstandRegel } from '@/components/common/StilstandRegel';
import { isStilstand, type StilstandSoort } from '@/components/common/stilstand';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import { LeadStilstandModal } from './LeadStilstandModal';
import { LeadStukken } from './LeadStukken';
import { useLeadAntwoord } from './useLeadAntwoord';
import { useAddToLead } from '@/hooks/useAddToLead';
import { useGlobalFileDropContext } from '@/hooks/useGlobalFileDropContext';

interface LeadDetailPanelProps {
  leadId: string | null;
  open: boolean;
  onClose: () => void;
}

export function LeadDetailPanel({ leadId, open, onClose }: LeadDetailPanelProps) {
  const { data: lead, isLoading } = useLead(leadId);
  const { data: initiatieven } = useInitiatieven();

  const updateLead = useUpdateLead();
  const moveLead = useMoveLead();
  const deleteLead = useDeleteLead();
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
  const personOptions = useInitiatiefPersonOptions(lead?.assignee ?? null, null);
  const { openNodeDetail } = useNodeDetail();

  const [editing, setEditing] = useState(false);
  /** Wat er via Toevoegen open staat. */
  const [nieuw, setNieuw] = useState<'contact' | 'onderwerp' | 'github' | 'woord' | 'kanaal' | 'update' | null>(null);
  const nietsNieuw = () => setNieuw(null);
  const bestanden = useRef<HTMLInputElement>(null);
  const tijdlijn = useRef<HTMLElement>(null);
  const [showStartCasus, setShowStartCasus] = useState(false);
  const gaNaar = useGaNaar();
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
    if (lead?.casus_id && lead.initiatief_id) gaNaar(casusPath(lead.initiatief_id, lead.casus_id));
  };

  // Naar Koelkast of Afgewezen vraagt eerst wie en waarom; dan pas opslaan.
  const [stilzetten, setStilzetten] = useState<StilstandSoort | null>(null);
  // De naam en kleur die het initiatief de kolom van de lead gaf.
  const { columns: leadKolommen } = useLeadColumns(lead?.initiatief_id ?? undefined);
  const leadKolom = leadKolommen.find((k) => k.slug === lead?.stage);

  // Een antwoord op het weekbericht: de link opent de lead en doet wat je koos.
  useLeadAntwoord(open ? lead : undefined, setStilzetten);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  if (!open) return null;

  const handleDelete = () => {
    if (!lead) return;
    setShowDeleteConfirm(true);
  };

  // In de voet, want die is in beeld waar je ook bent in de lead.
  const sleepvoet = (isDragging || adding) && (
    <nldd-container grow width="0">
      <nldd-banner
        variant="neutral"
        icon="upload"
        size="sm"
        text={adding ? 'Wordt toegevoegd aan deze lead...' : 'Laat los om toe te voegen aan deze lead'}
      />
    </nldd-container>
  );

  if (editing && lead) {
    return (
      <LeadBewerken
        lead={lead}
        leadTags={leadTags ?? []}
        publiekVast={publiekVast}
        voet={sleepvoet || undefined}
        onKlaar={() => setEditing(false)}
      />
    );
  }

  const kanSluiten = !!lead && !casusGestart && lead.stage !== 'afgewezen';
  const zet = (data: LeadUpdate) => lead && updateLead.mutateAsync({ id: lead.id, data });
  const kiesFase = (stage: string) => {
    if (!lead) return;
    if (isStilstand(stage)) setStilzetten(stage);
    else return moveLead.mutateAsync({ id: lead.id, stage });
  };
  const faseOpties = leadKolommen
    // Done volgt uit de casus; zelf kiezen kan niet.
    .filter((k) => k.slug !== LeadStage.DONE || lead?.stage === k.slug || !casussenAan)
    .map((k) => ({ value: k.slug, label: k.name }));

  return (
    <>
    <DetailVenster
      id={leadId}
      open={open}
      onClose={onClose}
      soort="Lead"
      titel={lead?.title}
      laden={isLoading}
      link={`/leads?lead=${leadId}`}
      voet={sleepvoet || undefined}
      stap={
        casusGestart ? (
          <NlddButton variant="primary" endIcon="arrow-right" onClick={gaNaarCasus} disabled={!lead?.initiatief_id} text="Naar de casus" />
        ) : kanCasusStarten ? (
          <NlddButton variant="primary" startIcon="sparkles" onClick={() => setShowStartCasus(true)} text="Casus starten" />
        ) : (
          kanSluiten && <NlddButton variant="secondary" startIcon="check-mark" onClick={() => setStilzetten('afgewezen')} text="Lead sluiten" />
        )
      }
      toevoegen={[
        { text: 'Contactpersoon', icon: 'person', onSelect: () => setNieuw('contact') },
        { text: 'Bijlage', icon: 'paperclip', onSelect: () => bestanden.current?.click() },
        { text: 'Onderwerp', icon: 'link', onSelect: () => setNieuw('onderwerp') },
        { text: 'Update', icon: 'megaphone', onSelect: () => setNieuw('update') },
        { text: 'Woord of naam om te volgen', icon: 'eye', onSelect: () => setNieuw('woord') },
        { text: 'GitHub-werk', icon: 'git-pull-request', onSelect: () => setNieuw('github') },
        // Na de start van een casus hangt het kanaal aan de casus; een nieuw hoort daar ook.
        ...(casusGestart ? [] : [{ text: 'Mattermost-kanaal', icon: 'message-rectangle-text', onSelect: () => setNieuw('kanaal') }]),
      ]}
      toevoegenBezig={adding}
      // Staat er al een volgende stap, dan is sluiten de uitzondering.
      acties={kanCasusStarten && kanSluiten ? [{ text: 'Lead sluiten', icon: 'check-mark', onSelect: () => setStilzetten('afgewezen') }] : undefined}
      onBewerken={() => setEditing(true)}
      onVerwijderen={publiekVast ? undefined : handleDelete}
      aangemaakt={lead?.created_at}
      bijgewerkt={lead?.updated_at}
    >
      {lead && (
        <>
          <LaatsteGebeurtenis
            lead={lead}
            onNaarTijdlijn={() => tijdlijn.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })}
          />
          {casusGestart && (
            <nldd-container layout="row" gap="8" vertical-alignment="center">
              <Badge color="groen">Casus gestart</Badge>
              <nldd-text size="sm" color="secondary">
                <p>
                  Uit deze lead is een casus gestart; het werk gaat verder op de casus. De lead kun je nog aanpassen, maar
                  zijn kolom volgt de casus op de RegelReis, hij blijft bij dit initiatief, en de publieke tekst ligt vast.
                  Een Mattermost-kanaal koppel je bij de casus.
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

          <Eigenschappen>
            {/* Opnieuw tekenen na Annuleer bij Koelkast of Gesloten: dan
                staat de keuze weer op de fase die de lead heeft. */}
            <KeuzeVeld
              key={stilzetten ?? 'fase'}
              label="Fase"
              options={faseOpties.length ? faseOpties : [{ value: lead.stage, label: LEAD_STAGE_LABELS[lead.stage] ?? lead.stage }]}
              value={lead.stage}
              disabled={casusGestart}
              onKies={kiesFase}
            />
            <PersoonVeld persoon={lead.assignee} options={personOptions} onKies={(assignee_id) => zet({ assignee_id })} />
          </Eigenschappen>
          <nldd-container layout="wrap" gap="16" vertical-alignment="top">
            <nldd-container grow width="240px">
              <RegelVeld
                label="Volgende actie"
                tekst={lead.next_action ?? ''}
                placeholder="Nog niets afgesproken"
                onOpslaan={(next_action) => zet({ next_action })}
              />
            </nldd-container>
            <nldd-container width="fit-content">
              <DatumVeld
                label="Actiedatum"
                datum={lead.next_action_date}
                teLaat={!!lead.next_action_date && isOverdue(lead.next_action_date)}
                onOpslaan={(next_action_date) => zet({ next_action_date })}
              />
            </nldd-container>
          </nldd-container>

          <TekstVeld
            label="Beschrijving"
            placeholder="Waar gaat deze lead over, en wat is de vraag?"
            tekst={lead.description ?? ''}
            bezig={updateLead.isPending}
            onOpslaan={(description) => updateLead.mutateAsync({ id: lead.id, data: { description } })}
          />

          <AfterPaint>
            <LeadTijdlijn
              lead={lead}
              plek={tijdlijn}
              publiekVast={publiekVast}
              nieuweUpdate={nieuw === 'update'}
              onNieuweUpdateKlaar={nietsNieuw}
            />

            {lead.contacts.length > 0 && (
              <DetailSection title="Externe contactpersonen" count={lead.contacts.length}>
                <nldd-list appearance="simple" dividers="never" accessible-label="Externe contactpersonen">
                  {lead.contacts.map((contact) => (
                    <ContactRow
                      key={contact.id}
                      contact={contact}
                      onRemove={() => removeContact.mutate({ leadId: lead.id, contactId: contact.id })}
                    />
                  ))}
                </nldd-list>
              </DetailSection>
            )}
            <AddLeadContactModal leadId={nieuw === 'contact' ? lead.id : null} onClose={nietsNieuw} />

            <Bijlagen
              bijlagen={lead.attachments.map((att) => ({
                id: att.id,
                naam: att.bestandsnaam,
                grootte: att.bestandsgrootte,
                link: att.soort === 'link' ? att.url : null,
                downloadUrl: att.soort === 'file' && att.bestand_beschikbaar ? getLeadAttachmentDownloadUrl(lead.id, att.id) : undefined,
                afbeelding: att.content_type?.startsWith('image/'),
                viaMattermost: att.source === 'mattermost',
              }))}
              onVerwijder={(attachmentId) => deleteAttachment.mutateAsync({ leadId: lead.id, attachmentId })}
            />
            <BestandKiezer ref={bestanden} onKies={(files) => void addToLead(lead, files)} />

            {lead.linked_nodes.length > 0 && (
              <DetailSection title="Gekoppelde onderwerpen" count={lead.linked_nodes.length}>
                <nldd-list appearance="simple" dividers="never" accessible-label="Gekoppelde onderwerpen">
                  {lead.linked_nodes.map((ln) => (
                    <LinkedNodeRow
                      key={ln.id}
                      title={ln.node_title}
                      onOpen={() => openNodeDetail(ln.node_id, lead.title)}
                      nodeType={ln.node_type}
                      onUnlink={() => unlinkNode.mutate({ leadId: lead.id, linkId: ln.id })}
                    />
                  ))}
                </nldd-list>
              </DetailSection>
            )}

            <LeadStukken leadId={lead.id} volgen={nieuw === 'woord'} onVolgenKlaar={nietsNieuw} />

            <LeadGitHubLinks
              leadId={lead.id}
              links={lead.github_links ?? []}
              koppelen={nieuw === 'github'}
              onKoppelenKlaar={nietsNieuw}
            />

            {!casusGestart && (
              <MattermostChannelsSection
                scope={{ type: 'lead', id: lead.id }}
                koppelen={nieuw === 'kanaal'}
                onKoppelenKlaar={nietsNieuw}
              />
            )}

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
                      <nldd-text size="sm" color="secondary"><p>Aanpak:</p></nldd-text>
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

            {(lead.organisatie_eenheid || lead.organization || lead.brought_by || lead.initiatief || (leadTags ?? []).length > 0) && (
              <DetailSection title="Gegevens">
                <Eigenschappen>
                  {(lead.organisatie_eenheid || lead.organization) && (
                    <Eigenschap label="Organisatie">
                      <DingLink
                        ding={lead.organisatie_eenheid && { soort: 'eenheid', id: lead.organisatie_eenheid.id }}
                        naam={lead.organisatie_eenheid?.naam ?? lead.organization ?? ''}
                      />
                    </Eigenschap>
                  )}
                  {lead.brought_by && (
                    <Eigenschap label="Binnengebracht door">
                      <PersonName id={lead.brought_by.id} naam={lead.brought_by.naam} size="sm" />
                    </Eigenschap>
                  )}
                  {lead.initiatief && (
                    <Eigenschap label="Initiatief">
                      <DingLink ding={{ soort: 'initiatief', id: lead.initiatief.id }} naam={lead.initiatief.naam} />
                    </Eigenschap>
                  )}
                  {(leadTags ?? []).length > 0 && (
                    <Eigenschap label="Tags">
                      <nldd-container layout="wrap" gap="6">
                        {(leadTags ?? []).map((lt) => (
                          <Badge key={lt.id} color="coolgray">{lt.tag.name}</Badge>
                        ))}
                      </nldd-container>
                    </Eigenschap>
                  )}
                </Eigenschappen>
              </DetailSection>
            )}
          </AfterPaint>
        </>
      )}
    </DetailVenster>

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
          lead.stage === stilzetten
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
    {nieuw === 'onderwerp' && lead && <LinkLeadNodeModal leadId={lead.id} onClose={nietsNieuw} />}
    </>
  );
}

interface ContactRowProps {
  contact: LeadContact;
  onRemove: () => void;
}

// The role stands in the line under the name, not in a tag beside it: a tag
// never shrinks, and on a phone it broke the functie off in the middle of a
// word. "Externe contactpersoon" is what the heading already says.
function ContactRow({ contact, onRemove }: ContactRowProps) {
  return (
    <PersonRow
      person={{ id: contact.person_id, naam: contact.person_naam, functie: contact.person_functie ?? undefined }}
      role={contact.rol === 'contactpersoon' ? undefined : (LEAD_CONTACT_ROL_LABELS[contact.rol] ?? contact.rol)}
      details={[contact.person_expertise]}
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
  onOpen: () => void;
  onUnlink: () => void;
}

function LinkedNodeRow({ title, nodeType, onOpen, onUnlink }: LinkedNodeRowProps) {
  return (
    <nldd-list-item>
      <nldd-icon-cell icon="link" size="16" />
      <nldd-cell width="full">
        <NlddActionText text={title} size="sm" onClick={onOpen} />
      </nldd-cell>
      <nldd-cell>
        <nldd-tag text={NODE_TYPE_LABELS[nodeType as NodeType] ?? nodeType} color="neutral" size="sm" />
      </nldd-cell>
      <nldd-cell>
        <NlddIconButton icon="close" accessibleLabel="Ontkoppelen" variant="neutral-transparent" size="sm" onClick={onUnlink} />
      </nldd-cell>
    </nldd-list-item>
  );
}
