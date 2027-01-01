import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { regels } from '@/utils/regels';
import { kort } from '@/utils/tekst';
import { siteNaam } from '@/utils/links';
import { Badge } from '@/components/common/Badge';
import { Select } from '@/components/common/Select';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import type { SelectOption } from '@/components/common/CreatableSelect';
import { Icon } from '@/components/nldd/Icon';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { NlddActionText } from '@/components/nldd/NlddLink';
import { eventValue, useNlddEvent, useNlddValue } from '@/components/nldd/events';
import {
  useApproveSuggestedEdge,
  useRejectSuggestedEdge,
  useResetSuggestedEdge,
  useUpdateSuggestedEdge,
  usePickUpParlementairItem,
  useRejectParlementairItem,
  useReopenParlementairItem,
  useCompleteParlementairReview,
} from '@/hooks/useParlementair';
import { useCreateEdge, useDeleteEdge } from '@/hooks/useEdges';
import { useQuery, useQueries } from '@tanstack/react-query';
import { getEdges } from '@/api/edges';
import { getNodeStakeholders } from '@/api/nodes';
import { useNodes, useCreateNode } from '@/hooks/useNodes';
import { useCreatableNodeTypeOptions } from '@/hooks/useNodeTypeOptions';
import { usePermissions } from '@/hooks/usePermissions';
import { queryKeys } from '@/hooks/queryKeys';
import { usePeople } from '@/hooks/usePeople';
import { useToast } from '@/contexts/ToastContext';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { buildPersonOptions } from '@/utils/personOptions';
import { useTags, useNodeTags, useAddTagToNode, useRemoveTagFromNode } from '@/hooks/useTags';
import type { ParlementairItem } from '@/types';
import { NodeType } from '@/types';
import {
  PARLEMENTAIR_STAND_LABELS,
  PARLEMENTAIR_STAND_COLORS,
  PARLEMENTAIR_TYPE_LABELS,
  NODE_TYPE_COLORS,
  formatFunctie,
} from '@/types';
import { MarkdownRenderer } from '@/components/common/MarkdownRenderer';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { DetailSection } from '@/components/common/DetailSection';
import { Eigenschappen, PersoonVeld } from '@/components/common/DetailVelden';
import { DetailVenster } from '@/components/common/DetailVenster';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { EDGE_TYPE_VOCABULARY } from '@/vocabulary';
import { formatDateLong } from '@/utils/dates';
import type { CompleteReviewData, NodeTagResponse, Tag } from '@/types';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useFormCheck } from '@/hooks/useFormCheck';

interface FollowUpTaskRow {
  title: string;
  assignee_id: string;
  deadline: string;
}

/**
 * Where a document link goes, named after its site. Not always
 * tweedekamer.nl: a search-term hit opens on tkconv, a bekendmaking on
 * officielebekendmakingen.nl, a news item on the site of the feed.
 */
function bekijkOp(url: string): string {
  return `Bekijk op ${siteNaam(url)}`;
}

/** The chamber for Kamer items; any other source (a blad, a feed) by its own name. */
const BRON_LABELS: Record<string, string> = {
  tweede_kamer: 'Tweede Kamer',
  eerste_kamer: 'Eerste Kamer',
};

/**
 * The document on its own site.
 */
function ExternalDocLink({ href, label }: { href: string; label: string }) {
  return <nldd-link href={href} target="_blank" size="sm" text={label} end-icon="external-link" />;
}

/**
 * A node title that opens the node's window on click. `nldd-link` is `href`-
 * only (a real navigation target), which this isn't: it opens a modal. So it
 * is `NlddButton` at its smallest transparent styling rather
 * than a raw `<button>`.
 */
function NlddButtonLink({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <NlddButton variant="neutral-transparent" size="sm" onClick={onClick} singleLine text={text} />
  );
}

/** A controlled `nldd-text-field` for a follow-up task's title. */
function FollowUpTitleField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddValue(ref, value);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));
  return <nldd-text-field ref={ref} placeholder="Omschrijving taak..." accessible-label="Omschrijving taak" />;
}

/** A controlled `nldd-date-field` for a follow-up task's deadline. */
function FollowUpDeadlineField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddValue(ref, value);
  useNlddEvent(ref, 'change', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));
  return <nldd-date-field ref={ref} accessible-label="Deadline" />;
}

interface TagTokenFieldProps {
  nodeTags: NodeTagResponse[] | undefined;
  allTags: Tag[] | undefined;
  onAdd: (tagId: string) => void;
  onAddNew: (tagName: string) => void;
  /** Absent without the right to remove one: the tag then comes back. */
  onRemove?: (tagId: string) => void;
}

/**
 * `nldd-token-field` for the corpus node's tags: chips are the existing tags
 * (dismissible), the slotted menu is every known tag (the field hides options
 * already present as tokens itself, see `_hideSelectedMenuItems` in
 * token-field.js), and `allow-custom` lets a typed name that matches nothing
 * create a new tag. The element owns the dropdown state itself: highlight
 * index, click-outside, arrow keys.
 *
 * `.values` is a live property, not a reflected attribute — like
 * `CreatableSelect`'s `.text`, it is written imperatively only when it has
 * actually diverged from the tags this node has, to avoid fighting the
 * element's own state while the user is mid-selection.
 */
function TagTokenField({ nodeTags, allTags, onAdd, onAddNew, onRemove }: TagTokenFieldProps) {
  const ref = useRef<HTMLElement & { values?: string[] }>(null);
  const currentIds = useMemo(() => (nodeTags ?? []).map((nt) => nt.tag.id), [nodeTags]);
  const tagById = useMemo(() => new Map((allTags ?? []).map((t) => [t.id, t])), [allTags]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const current = el.values ?? [];
    if (current.length !== currentIds.length || !currentIds.every((id) => current.includes(id))) {
      el.values = currentIds;
    }
  }, [currentIds]);

  const handleChange = useCallback(
    (event: Event) => {
      const nextValues = (event as CustomEvent<{ values?: string[] }>).detail?.values ?? [];
      const added = nextValues.find((v) => !currentIds.includes(v));
      const removedId = currentIds.find((id) => !nextValues.includes(id));
      if (removedId) {
        if (onRemove) onRemove(removedId);
        else if (ref.current) ref.current.values = currentIds;
      } else if (added) {
        // A known tag id commits as itself; free text (no matching menu item,
        // hence no id) commits as its own typed name.
        if (tagById.has(added)) onAdd(added);
        else onAddNew(added);
      }
    },
    [currentIds, tagById, onAdd, onAddNew, onRemove],
  );
  useNlddEvent(ref, 'change', handleChange);

  return (
    <nldd-token-field
      ref={ref}
      placeholder="Tag zoeken of toevoegen..."
      allow-custom
      accessible-label="Tags"
    >
      <nldd-menu>
        {(allTags ?? []).map((tag) => (
          <nldd-menu-item key={tag.id} value={tag.id} text={tag.name} />
        ))}
      </nldd-menu>
    </nldd-token-field>
  );
}

/**
 * De relevantiescore met de reden die het model gaf. De score stuurt of dit
 * stuk in Mattermost verschijnt; juist de reden vertelt waarom een zoekterm
 * te breed staat.
 */
function relevantieVan(extra?: Record<string, unknown>): string | null {
  const score = extra?.relevantie_score;
  if (typeof score !== 'number') return null;
  const reden = typeof extra?.relevantie_reden === 'string' ? extra.relevantie_reden : '';
  return reden ? `${score}: ${reden}` : String(score);
}

interface ParlementairVensterProps {
  item: ParlementairItem;
  open: boolean;
  /** Also called once the item is dealt with. */
  onClose: () => void;
  /** It has been decided on: to the next one, or back to the list. */
  onKlaar: () => void;
  kolom?: boolean;
}

/** A Kamerstuk in its window, with the decision fixed at the bottom. */
export function ParlementairVenster({ item, open, onClose, onKlaar, kolom }: ParlementairVensterProps) {
  const [heleTekst, setHeleTekst] = useState(false);
  const [eigenaarId, setEigenaarId] = useState('');
  const [followUpTasks, setFollowUpTasks] = useState<FollowUpTaskRow[]>([]);
  const [showAddEdge, setShowAddEdge] = useState(false);
  const [newEdgeTargetId, setNewEdgeTargetId] = useState('');
  const [newEdgeTypeId, setNewEdgeTypeId] = useState('');
  const [newNodeType, setNewNodeType] = useState<string>(NodeType.DOSSIER);
  const newNodeTypeOptions = useCreatableNodeTypeOptions();
  // The same rights the backend asks for: without them every press is a 403.
  const { hasPermission } = usePermissions();
  const canReview = hasPermission('parlementair:review');
  const { openNodeDetail } = useNodeDetail();

  const { nodeLabel, edgeLabel } = useVocabulary();
  const approveEdge = useApproveSuggestedEdge();
  const rejectEdge = useRejectSuggestedEdge();
  const resetEdge = useResetSuggestedEdge();
  const updateSuggestedEdge = useUpdateSuggestedEdge();
  const pickUp = usePickUpParlementairItem();
  const rejectItem = useRejectParlementairItem();
  const reopenItem = useReopenParlementairItem();
  const completeReview = useCompleteParlementairReview();
  const createEdge = useCreateEdge();
  const deleteEdge = useDeleteEdge();
  const createNode = useCreateNode();
  const { data: people } = usePeople();
  const { currentPerson } = useCurrentPerson();
  const { showSuccess } = useToast();
  const { data: allNodes } = useNodes();
  const { data: allTags } = useTags();
  const { data: nodeTags } = useNodeTags(item.corpus_node_id ?? '');
  const addTag = useAddTagToNode();
  const removeTag = useRemoveTagFromNode();

  const corpusNodeId = item.corpus_node_id;
  const { data: nodeEdges } = useQuery({
    queryKey: queryKeys.edges.list({ node_id: corpusNodeId ?? undefined }),
    queryFn: () => getEdges({ node_id: corpusNodeId! }),
    enabled: !!corpusNodeId,
  });

  // Fetch stakeholders for the corpus node and all connected nodes
  const uniqueNodeIds = useMemo(() => {
    if (!corpusNodeId) return [];
    const ids = [corpusNodeId, ...(nodeEdges ?? []).map((e) =>
      e.from_node_id === corpusNodeId ? e.to_node_id : e.from_node_id,
    )];
    return [...new Set(ids)];
  }, [corpusNodeId, nodeEdges]);
  const stakeholderQueries = useQueries({
    queries: uniqueNodeIds.map((nodeId) => ({
      queryKey: ['node-stakeholders', nodeId],
      queryFn: () => getNodeStakeholders(nodeId),
    })),
  });
  const relevantPersonIds = new Set(
    stakeholderQueries
      .flatMap((q) => q.data ?? [])
      .filter((s) => s.rol === 'eigenaar')
      .map((s) => s.person.id),
  );

  // Helper for functie display
  const functieLabel = formatFunctie;

  // People options sorted: self first, then relevant eigenaren, then the rest
  const sortedPeople = [...(people ?? [])].sort((a, b) => {
    const aRel = relevantPersonIds.has(a.id);
    const bRel = relevantPersonIds.has(b.id);
    if (aRel !== bRel) return aRel ? -1 : 1;
    return a.naam.localeCompare(b.naam);
  });
  const sortedPeopleOptions: SelectOption[] = buildPersonOptions(
    sortedPeople, currentPerson, (p) => ({
      value: p.id,
      label: p.naam,
      description: functieLabel(p.functie),
    }),
  );

  // Edge type options
  const edgeTypeOptions: SelectOption[] = Object.keys(EDGE_TYPE_VOCABULARY).map((key) => ({
    value: key,
    label: edgeLabel(key),
  }));

  // Target node options for new edges
  const targetOptions: SelectOption[] = (allNodes ?? [])
    .filter((n) => n.id !== corpusNodeId)
    .map((n) => ({
      value: n.id,
      label: n.title,
      description: nodeLabel(n.node_type),
    }));

  const handleCreateNode = useCallback(
    async (text: string): Promise<string | null> => {
      const node = await createNode.mutateAsync({
        title: text,
        node_type: newNodeType as NodeType,
      });
      return node.id;
    },
    [createNode, newNodeType],
  );

  const ownerCheck = useFormCheck({ owner: !eigenaarId && 'Er moet een eigenaar gekozen zijn.' });
  const edgeCheck = useFormCheck(
    {
      target: !newEdgeTargetId && 'Er moet een onderwerp gekozen zijn.',
      type: !newEdgeTypeId && 'Er moet een type gekozen zijn.',
    },
    showAddEdge,
  );

  const handleCompleteSubmit = () => {
    if (!ownerCheck.check()) return;
    const data: CompleteReviewData = {
      eigenaar_id: eigenaarId,
      tasks: followUpTasks
        .filter((t) => t.title.trim())
        .map((t) => ({
          title: t.title,
          assignee_id: t.assignee_id || undefined,
          deadline: t.deadline || undefined,
        })),
    };
    completeReview.mutate(
      { id: item.id, data },
      {
        onSuccess: () => {
          setEigenaarId('');
          setFollowUpTasks([]);
          onKlaar();
        },
      },
    );
  };

  const handleAddEdge = async () => {
    if (!corpusNodeId || !edgeCheck.check()) return;
    try {
      await createEdge.mutateAsync({
        from_node_id: corpusNodeId,
        to_node_id: newEdgeTargetId,
        edge_type_id: newEdgeTypeId,
      });
      setNewEdgeTargetId('');
      setNewEdgeTypeId('');
      setShowAddEdge(false);
    } catch {
      // Error already handled by useMutationWithError
    }
  };

  const addTaskRow = () => {
    setFollowUpTasks([...followUpTasks, { title: '', assignee_id: '', deadline: '' }]);
  };

  const updateTaskRow = (index: number, field: keyof FollowUpTaskRow, value: string) => {
    setFollowUpTasks(followUpTasks.map((t, i) => (i === index ? { ...t, [field]: value } : t)));
  };

  const removeTaskRow = (index: number) => {
    setFollowUpTasks(followUpTasks.filter((_, i) => i !== index));
  };

  // Sort suggested edges: confidence desc, then node type alphabetically
  const sortedSuggestedEdges = [...(item.suggested_edges ?? [])].sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    const typeA = a.target_node?.node_type ?? '';
    const typeB = b.target_node?.node_type ?? '';
    return typeA.localeCompare(typeB);
  });


  // Edges manually added (not from suggested edges)
  const suggestedEdgeIds = new Set(
    (item.suggested_edges ?? []).filter((se) => se.edge_id).map((se) => se.edge_id),
  );
  const manualEdges = (nodeEdges ?? []).filter(
    (e) => !suggestedEdgeIds.has(e.id),
  ).sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  const typeLabel = PARLEMENTAIR_TYPE_LABELS[item.type] ?? item.type;

  const stand = item.stand ?? item.status;
  // Judging comes after someone took it: until then the window only asks who.
  const beoordeelt = canReview && item.status === 'imported' && !!item.opgepakt_door;
  const relevantie = relevantieVan(item.extra_data);
  // Without a connection that window only repeats this title.
  const beleidLink = nodeEdges?.length ? corpusNodeId : undefined;

  const body = (
    <>
      {canReview && item.status === 'imported' && (
        <Eigenschappen>
          <PersoonVeld
            persoon={item.opgepakt_door}
            options={item.opgepakt_door ? sortedPeopleOptions : [{ value: '', label: 'Niemand' }, ...sortedPeopleOptions]}
            onKies={(personId) => personId && pickUp.mutateAsync({ id: item.id, personId })}
          />
        </Eigenschappen>
      )}
      <DetailMetadataGrid
        items={[
          { label: 'Status', value: <Badge color={PARLEMENTAIR_STAND_COLORS[stand]}>{PARLEMENTAIR_STAND_LABELS[stand]}</Badge> },
          { label: 'Datum', value: item.datum && formatDateLong(item.datum) },
          { label: 'Deadline', value: item.deadline && formatDateLong(item.deadline) },
          { label: 'Zaaknummer', value: item.zaak_nummer },
          { label: 'Bron', value: BRON_LABELS[item.bron] ?? item.bron },
          { label: 'Ministerie', value: item.ministerie },
          { label: 'Zaak', value: item.titel, span: 2 },
          // Why it came through at all, in the words of the model.
          { label: 'Relevantie', value: relevantie, span: 2 },
        ]}
      />

      {/* Quick links bar */}
      {(beleidLink || item.document_url) && (
        <nldd-container layout="row" gap="12" vertical-alignment="center">
          {beleidLink && (
            <nldd-text size="sm"><p><NlddActionText onClick={() => openNodeDetail(beleidLink)} text="Bekijk bij Beleid" /></p></nldd-text>
          )}
          {item.document_url && (
            <ExternalDocLink href={item.document_url} label={bekijkOp(item.document_url)} />
          )}
        </nldd-container>
      )}

      {/* Indieners */}
      {item.indieners && item.indieners.length > 0 && (
        <DetailSection title="Indieners">
          <nldd-container layout="wrap" gap="4">
            {item.indieners.map((indiener) => (
              <Badge key={indiener} color="paars">{indiener}</Badge>
            ))}
          </nldd-container>
        </DetailSection>
      )}

      {/* Summary */}
      {item.llm_samenvatting && (
        <DetailSection title="Samenvatting">
          <MarkdownRenderer content={item.llm_samenvatting} />
        </DetailSection>
      )}

      {/* Connecting it to a topic is the point of reading it, so this comes before the full text. */}
      <DetailSection
        title="Verbindingen"
        count={sortedSuggestedEdges.length + manualEdges.length}
        action={!showAddEdge && corpusNodeId && hasPermission('edge:create') && (
          <NlddButton variant="neutral-transparent" size="sm" startIcon="plus" onClick={() => setShowAddEdge(true)} text="Toevoegen" accessibleLabel="Verbinding toevoegen" />
        )}
      >

        {/* Suggested edges list */}
        {sortedSuggestedEdges.length > 0 && (
          <nldd-list type="list" appearance="box-tinted" dividers="always">
            {sortedSuggestedEdges.map((edge) => (
              <nldd-list-item key={edge.id}>
                <nldd-cell width="full">
                  <nldd-container layout="row" width="full" gap="8" horizontal-alignment="right" vertical-alignment="top">
                    <nldd-container gap="2" width="full">
                      <nldd-container layout="row" gap="6" vertical-alignment="center">
                        {edge.status === 'pending' && canReview ? (
                          <Select
                            value={edge.edge_type_id}
                            aria-label="Type verbinding"
                            onChange={(e) =>
                              updateSuggestedEdge.mutate({
                                id: edge.id,
                                data: { edge_type_id: e.target.value },
                              })
                            }
                            options={Object.keys(EDGE_TYPE_VOCABULARY).map((key) => ({
                              value: key,
                              label: edgeLabel(key),
                            }))}
                          />
                        ) : (
                          <Badge color="donkerblauw">{edgeLabel(edge.edge_type_id)}</Badge>
                        )}
                      </nldd-container>
                      {edge.target_node && (
                        <nldd-container layout="row" gap="6" vertical-alignment="center">
                          <Badge color={NODE_TYPE_COLORS[edge.target_node.node_type]} dot>
                            {nodeLabel(edge.target_node.node_type)}
                          </Badge>
                          <NlddButtonLink
                            text={edge.target_node.title}
                            onClick={() => openNodeDetail(edge.target_node_id)}
                          />
                        </nldd-container>
                      )}
                      <nldd-container layout="row" gap="6" vertical-alignment="center">
                        <nldd-text size="xs" color="secondary">
                          <p>{Math.round(edge.confidence * 100)}% zeker</p>
                        </nldd-text>
                        {edge.reason && (
                          <nldd-text size="xs" color="secondary">
                            <p>— {edge.reason}</p>
                          </nldd-text>
                        )}
                      </nldd-container>
                    </nldd-container>

                    {/* Actions on the right */}
                    <nldd-container layout="row" width="fit-content" gap="2" vertical-alignment="center" padding-top="4">
                      {canReview && edge.status === 'pending' && (
                        <>
                          <NlddIconButton
                            icon="check-mark"
                            accessibleLabel="Goedkeuren"
                            variant="neutral-transparent"
                            size="sm"
                            onClick={() => approveEdge.mutate(edge.id)}
                          />
                          <NlddIconButton
                            icon="trash"
                            accessibleLabel="Afwijzen"
                            variant="neutral-transparent"
                            size="sm"
                            onClick={() => rejectEdge.mutate(edge.id)}
                          />
                        </>
                      )}
                      {canReview && edge.status !== 'pending' && (
                        <NlddIconButton
                          icon="undo"
                          accessibleLabel="Ongedaan maken"
                          variant="neutral-transparent"
                          size="sm"
                          onClick={() => resetEdge.mutate(edge.id)}
                        />
                      )}
                    </nldd-container>
                  </nldd-container>
                </nldd-cell>
              </nldd-list-item>
            ))}
          </nldd-list>
        )}

        {/* Manually added edges */}
        {manualEdges.length > 0 && (
          <nldd-list type="list" appearance="box-tinted" dividers="always">
            {manualEdges.map((edge) => {
              const isOutgoing = edge.from_node_id === corpusNodeId;
              const otherNode = isOutgoing ? edge.to_node : edge.from_node;
              const otherNodeId = isOutgoing ? edge.to_node_id : edge.from_node_id;
              return (
                <nldd-list-item key={edge.id}>
                  <nldd-cell width="full">
                    <nldd-container layout="row" width="full" gap="8" horizontal-alignment="right" vertical-alignment="top">
                      <nldd-container gap="2" width="full">
                        <nldd-container layout="row" gap="6" vertical-alignment="center">
                          <Badge color="donkerblauw">{edgeLabel(edge.edge_type_id)}</Badge>
                        </nldd-container>
                        {otherNode && (
                          <nldd-container layout="row" gap="6" vertical-alignment="center">
                            <Badge color={NODE_TYPE_COLORS[otherNode.node_type]} dot>
                              {nodeLabel(otherNode.node_type)}
                            </Badge>
                            <NlddButtonLink
                              text={otherNode.title}
                              onClick={() => openNodeDetail(otherNodeId)}
                            />
                          </nldd-container>
                        )}
                      </nldd-container>
                      {hasPermission('edge:delete') && (
                        <NlddIconButton
                          icon="trash"
                          accessibleLabel="Verwijderen"
                          variant="neutral-transparent"
                          size="sm"
                          onClick={() => deleteEdge.mutate(edge.id)}
                        />
                      )}
                    </nldd-container>
                  </nldd-cell>
                </nldd-list-item>
              );
            })}
          </nldd-list>
        )}

        {!corpusNodeId && hasPermission('edge:create') && (
          <nldd-text size="xs" color="secondary">
            <p>Dit Kamerstuk staat nog niet bij Beleid. Daarom kun je nog geen verbinding toevoegen.</p>
          </nldd-text>
        )}

        {/* Add new edge form */}
        {showAddEdge && corpusNodeId && (
          <nldd-list appearance="box-tinted">
            <nldd-list-item>
              <nldd-cell width="full">
                <nldd-container gap="8" width="full" padding-inline="4">
                  <nldd-container layout="row" gap="6" vertical-alignment="center">
                    <Icon name="link" size="sm" />
                    <nldd-text size="xs" weight="medium"><p>Nieuwe verbinding</p></nldd-text>
                  </nldd-container>
                  <nldd-container gap="8">
                    <CreatableSelect
                      value={newEdgeTargetId}
                      onChange={setNewEdgeTargetId}
                      options={targetOptions}
                      placeholder="Kies een onderwerp..."
                      error={edgeCheck.errors.target}
                      onCreate={handleCreateNode}
                      createLabel="Typ een nieuwe titel om een onderwerp aan te maken"
                    />
                    {!newEdgeTargetId && (
                      <CreatableSelect
                        label="Type bij nieuw onderwerp"
                        value={newNodeType}
                        onChange={setNewNodeType}
                        options={newNodeTypeOptions}
                        searchable={false}
                        required
                      />
                    )}
                    <CreatableSelect
                      value={newEdgeTypeId}
                      onChange={setNewEdgeTypeId}
                      options={edgeTypeOptions}
                      placeholder="Type verbinding..."
                      error={edgeCheck.errors.type}
                    />
                  </nldd-container>
                  {createEdge.isError && (
                    <nldd-text size="xs" color="critical">
                      <p>{(createEdge.error as { body?: { detail?: string } })?.body?.detail || 'Verbinding aanmaken is niet gelukt'}</p>
                    </nldd-text>
                  )}
                  <nldd-container layout="row" gap="8" vertical-alignment="center">
                    <NlddButton
                      size="sm"
                      onClick={handleAddEdge}
                      loading={createEdge.isPending}
                      text="Voeg toe"
                    />
                    <NlddButton
                      size="sm"
                      variant="neutral-transparent"
                      onClick={() => {
                        setShowAddEdge(false);
                        setNewEdgeTargetId('');
                        setNewEdgeTypeId('');
                        createEdge.reset();
                      }}
                      text="Annuleer"
                    />
                  </nldd-container>
                </nldd-container>
              </nldd-cell>
            </nldd-list-item>
          </nldd-list>
        )}
      </DetailSection>

      {/* Document text */}
      {item.document_tekst && (
        <DetailSection title="Tekst">
          <nldd-box>
            <nldd-container gap="8" padding="12">
              <nldd-text size="sm" color="secondary">
                <p>{regels(heleTekst ? item.document_tekst : kort(item.document_tekst, 600))}</p>
              </nldd-text>
              {item.document_tekst.length > 600 && (
                <nldd-container layout="row">
                  <NlddButton
                    variant="neutral-transparent"
                    size="sm"
                    text={heleTekst ? 'Minder tonen' : 'Hele tekst tonen'}
                    onClick={() => setHeleTekst((v) => !v)}
                  />
                </nldd-container>
              )}
            </nldd-container>
          </nldd-box>
        </DetailSection>
      )}

      {/* Matched tags */}
      {item.matched_tags && item.matched_tags.length > 0 && (
        <DetailSection title="Gevonden tags">
          <nldd-container layout="wrap" gap="4">
            {item.matched_tags.map((tag) => (
              <Badge key={tag} color="donkerblauw">{tag}</Badge>
            ))}
          </nldd-container>
        </DetailSection>
      )}

      {/* Tags on corpus node */}
      {corpusNodeId && (
        <DetailSection title="Tags">
          {!hasPermission('tag:create') ? (
            <nldd-container layout="wrap" gap="4">
              {nodeTags?.map((nt) => <Badge key={nt.id} color="coolgray">{nt.tag.name}</Badge>)}
              {nodeTags?.length === 0 && (
                <nldd-text size="xs" color="secondary"><p>Geen tags</p></nldd-text>
              )}
            </nldd-container>
          ) : <TagTokenField
            nodeTags={nodeTags}
            allTags={allTags}
            onAdd={(tagId) => addTag.mutate({ nodeId: corpusNodeId, data: { tag_id: tagId } })}
            onAddNew={(tagName) => addTag.mutate({ nodeId: corpusNodeId, data: { tag_name: tagName } })}
            onRemove={
              hasPermission('tag:delete')
                ? (tagId) => removeTag.mutate({ nodeId: corpusNodeId, tagId })
                : undefined
            }
          />}
        </DetailSection>
      )}

      {/* Follow-up tasks */}
      {beoordeelt && (
        <DetailSection
          title="Vervolgacties"
          action={<NlddButton variant="neutral-transparent" size="sm" startIcon="plus" onClick={addTaskRow} text="Toevoegen" accessibleLabel="Taak toevoegen" />}
        >
          {followUpTasks.length > 0 && (
            <nldd-list appearance="box-tinted">
              {followUpTasks.map((task, index) => (
                <nldd-list-item key={index}>
                  <nldd-cell width="full">
                    <nldd-container layout="row" width="full" gap="8" horizontal-alignment="right" vertical-alignment="top" padding-inline="4">
                      <nldd-container gap="8" width="full">
                        <FollowUpTitleField
                          value={task.title}
                          onChange={(v) => updateTaskRow(index, 'title', v)}
                        />
                        <nldd-container layout="wrap" gap="8">
                          <nldd-container grow width="200px">
                            <CreatableSelect
                              value={task.assignee_id}
                              onChange={(v) => updateTaskRow(index, 'assignee_id', v)}
                              options={sortedPeopleOptions}
                              placeholder="Toewijzen aan..."
                            />
                          </nldd-container>
                          <FollowUpDeadlineField
                            value={task.deadline}
                            onChange={(v) => updateTaskRow(index, 'deadline', v)}
                          />
                        </nldd-container>
                      </nldd-container>
                      <NlddIconButton
                        icon="trash"
                        accessibleLabel="Verwijderen"
                        variant="neutral-transparent"
                        size="sm"
                        onClick={() => removeTaskRow(index)}
                      />
                    </nldd-container>
                  </nldd-cell>
                </nldd-list-item>
              ))}
            </nldd-list>
          )}
        </DetailSection>
      )}

      {/* Eigenaar — last decision before submit */}
      {beoordeelt && (
        <nldd-container max-width="320px">
          <CreatableSelect
            label="Eigenaar"
            value={eigenaarId}
            onChange={setEigenaarId}
            options={sortedPeopleOptions}
            placeholder="Kies een eigenaar..."
            required
            error={ownerCheck.errors.owner}
          />
        </nldd-container>
      )}
    </>
  );

  const hasActions = canReview && ['imported', 'out_of_scope', 'rejected'].includes(item.status);
  const actions = (
    <>
      {item.status === 'imported' && (
        <nldd-container layout="row" gap="12" vertical-alignment="center">
          {item.opgepakt_door ? (
            <NlddButton
              onClick={handleCompleteSubmit}
              loading={completeReview.isPending}
              text="Beoordeling afronden"
            />
          ) : currentPerson && (
            <NlddButton
              onClick={() =>
                pickUp.mutate(
                  { id: item.id, personId: currentPerson.id },
                  { onSuccess: () => showSuccess('Opgepakt. Het staat nu bij je taken.') },
                )
              }
              loading={pickUp.isPending}
              text="Pak op"
            />
          )}
          <NlddButton
            variant="neutral-transparent"
            disabled={rejectItem.isPending}
            onClick={() => rejectItem.mutate(item.id, { onSuccess: onKlaar })}
            text="Niet relevant"
          />
        </nldd-container>
      )}
      {(item.status === 'out_of_scope' || item.status === 'rejected') && (
        <nldd-container layout="row">
          <NlddButton
            variant="neutral-transparent"
            startIcon="undo"
            onClick={() => reopenItem.mutate(item.id, { onSuccess: onKlaar })}
            disabled={reopenItem.isPending}
            loading={reopenItem.isPending}
            text="Heropenen voor beoordeling"
          />
        </nldd-container>
      )}
    </>
  );

  return (
    <DetailVenster
      id={item.id}
      open={open}
      onClose={onClose}
      kolom={kolom}
      soort={typeLabel}
      titel={item.onderwerp}
      link={`/parlementair?item=${item.id}`}
      bewerkt={showAddEdge || followUpTasks.length > 0}
      stap={hasActions ? actions : undefined}
    >
      {body}
    </DetailVenster>
  );
}
