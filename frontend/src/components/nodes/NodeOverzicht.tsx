import { useState } from 'react';
import { usePermissions } from '@/hooks/usePermissions';
import { AfterPaint } from '@/components/common/AfterPaint';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { DetailSection } from '@/components/common/DetailSection';
import { DingLink } from '@/components/common/DingLink';
import { FileUpload } from '@/components/common/FileUpload';
import { Input } from '@/components/common/Input';
import { Koppelingen } from '@/components/common/Koppelingen';
import { LijstRij } from '@/components/common/LijstRij';
import { ReferencesList } from '@/components/common/ReferencesList';
import { RelatedItemsList } from '@/components/common/RelatedItemsList';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { Select } from '@/components/common/Select';
import { FinancieelOverzichtPanel } from '@/components/financieel/FinancieelOverzichtPanel';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { NlddActionText } from '@/components/nldd/NlddLink';
import { PersonRow } from '@/components/people/PersonRow';
import { TaskCreateForm } from '@/components/tasks/TaskCreateForm';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useToast } from '@/contexts/ToastContext';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { deleteBijlage, getBijlageDownloadUrl, updateNodeBronDetail, uploadBijlage } from '@/api/nodes';
import { useKeten, useStukkenOver } from '@/hooks/useInitiatiefBeleid';
import { useKoppelingen } from '@/hooks/useKoppelingen';
import { useNodeBijlage, useNodeBronDetail, useNodeNeighbors, useNodeStakeholders } from '@/hooks/useNodes';
import { useGaNaar } from '@/hooks/useOpenDing';
import { useAddTagToNode, useNodeTags, useRemoveTagFromNode, useTags } from '@/hooks/useTags';
import { useTasks } from '@/hooks/useTasks';
import { BRON_TYPE_LABELS, NODE_TYPE_COLORS, NodeType, PARLEMENTAIR_TYPE_LABELS, STAKEHOLDER_ROL_LABELS, TaskStatus, titleCase, type CorpusNode, type NodeStakeholder } from '@/types';
import { bestandsgrootte } from '@/utils/bestandsgrootte';
import { formatDateLong, formatDateShort } from '@/utils/dates';
import type { NodeTab } from '@/utils/nodeTabs';
import { isClosedTask } from '@/utils/taskStatus';
import { NlddTagToken } from './NlddTagToken';
import { BeleidskompasPanel } from './beleidskompas/BeleidskompasPanel';

interface NodeOverzichtProps {
  node: CorpusNode;
  onShowTab: (tab: NodeTab) => void;
}

/** The section "Overzicht" of a node: what it is, and a few rows of every other section. */
export function NodeOverzicht({ node, onShowTab }: NodeOverzichtProps) {
  const nodeId = node.id;
  const { data: stakeholders } = useNodeStakeholders(nodeId);
  const { closeNodeDetail } = useNodeDetail();
  const hasBudget =
    node.node_type === NodeType.INSTRUMENT || node.node_type === NodeType.MAATREGEL || node.node_type === NodeType.DOEL;

  return (
    <nldd-container gap="24">
      {node.node_type === NodeType.DOSSIER && (
        <BeleidskompasPanel
          nodeId={nodeId}
          stakeholderCount={stakeholders?.length ?? 0}
          onNavigateToStakeholders={() => onShowTab('stakeholders')}
        />
      )}

      <WieWerktEraan node={node} />

      {node.description && (
        <DetailSection title="Beschrijving">
          <RichTextDisplay content={node.description} />
        </DetailSection>
      )}

      <Keten node={node} onShowAll={() => onShowTab('connections')} />

      {hasBudget && (
        <FinancieelOverzichtPanel nodeId={nodeId} nodeType={node.node_type} />
      )}

      {node.node_type === NodeType.BRON && <Bron nodeId={nodeId} />}

      <AfterPaint>
        <Kamerstukken nodeId={nodeId} />
        <Verbindingen node={node} onShowAll={() => onShowTab('connections')} />
        <Taken node={node} stakeholders={stakeholders ?? []} onShowAll={() => onShowTab('tasks')} />
        <Betrokkenen stakeholders={stakeholders ?? []} onShowAll={() => onShowTab('stakeholders')} />
        {/* With a budget the opdrachten stand in the financial overview. */}
        <Koppelingen van="nodes" id={nodeId} naam={node.title} zonder={hasBudget ? ['initiatief', 'opdracht'] : ['initiatief']} onClose={closeNodeDetail} />
        <Tags nodeId={nodeId} />
        <ReferencesList targetId={nodeId} parentLabel={node.title} />

        {node.metadata && Object.keys(node.metadata).length > 0 && (
          <DetailSection title="Metadata">
            <DetailMetadataGrid
              items={Object.entries(node.metadata).map(([key, value]) => ({
                label: titleCase(key.replace(/_/g, ' ')),
                value: String(value),
              }))}
            />
          </DetailSection>
        )}

        <DetailMetadataGrid
          items={[
            { label: 'Aangemaakt', value: formatDateLong(node.created_at) },
            { label: 'Laatst bijgewerkt', value: node.updated_at ? formatDateLong(node.updated_at) : null },
          ]}
        />
      </AfterPaint>
    </nldd-container>
  );
}

/** The initiatieven that work on it, on top: whom to ask. */
function WieWerktEraan({ node }: { node: CorpusNode }) {
  const { data = [] } = useKoppelingen('nodes', node.id);
  const initiatieven = data.filter((k) => k.soort === 'initiatief');
  if (initiatieven.length === 0) return null;
  return (
    <DetailMetadataGrid
      items={[{
        label: 'Wie werkt eraan',
        value: (
          <nldd-container layout="wrap" gap="12">
            {initiatieven.map((i) => <DingLink key={i.id} ding={i} naam={i.titel} size="md" />)}
          </nldd-container>
        ),
      }]}
    />
  );
}

/** How many of one kind stand in the chain before the rest is only counted. */
const PER_STAP = 3;

/** Why it is there and what it leads to: one line down from problem to goal, this one in its place. */
function Keten({ node, onShowAll }: { node: CorpusNode; onShowAll: () => void }) {
  const { data: keten = [] } = useKeten(node.id);
  const { nodeLabel } = useVocabulary();
  const { openNodeDetail } = useNodeDetail();
  if (keten.length === 0) return null;
  const stappen = [...new Set(keten.map((n) => n.node_type))];
  return (
    <DetailSection title="Van probleem naar doel">
      <nldd-list appearance="box-base" accessible-label="Van probleem naar doel">
        {stappen.flatMap((stap) => {
          const hier = keten.filter((n) => n.node_type === stap);
          // This one always stands there, also when it is the tenth by name.
          const shown = [...hier].sort((a, b) => Number(b.id === node.id) - Number(a.id === node.id)).slice(0, PER_STAP);
          const meer = hier.length - shown.length;
          return [
            ...shown.map((n) => n.id === node.id ? (
              <LijstRij key={n.id} titel={n.titel} feiten={[nodeLabel(stap), 'je bent hier']} huidig />
            ) : (
              <LijstRij key={n.id} titel={n.titel} feiten={[nodeLabel(stap)]} onOpen={() => openNodeDetail(n.id, node.title)} />
            )),
            meer > 0 && <LijstRij key={`${stap}-meer`} titel={`Nog ${meer} van de soort ${nodeLabel(stap).toLowerCase()}`} gedempt onOpen={onShowAll} />,
          ];
        })}
      </nldd-list>
    </DetailSection>
  );
}

function Kamerstukken({ nodeId }: { nodeId: string }) {
  const { hasPermission } = usePermissions();
  const { data } = useStukkenOver(nodeId, hasPermission('parlementair:read'));
  const gaNaar = useGaNaar();
  const [alles, setAlles] = useState(false);
  if (!data?.totaal) return null;
  return (
    <DetailSection title="Kamerstukken" count={data.totaal}>
      <nldd-list appearance="box-base" accessible-label="Kamerstukken">
        {(alles ? data.stukken : data.stukken.slice(0, 5)).map((stuk) => (
          <LijstRij
            key={stuk.id}
            titel={stuk.titel}
            feiten={[PARLEMENTAIR_TYPE_LABELS[stuk.type] ?? stuk.type]}
            datum={stuk.datum ? { tekst: formatDateShort(stuk.datum) } : null}
            onOpen={() => gaNaar(`/parlementair?item=${stuk.id}`)}
          />
        ))}
      </nldd-list>
      {data.stukken.length > 5 && !alles && (
        <NlddButton
          text={data.totaal > data.stukken.length ? `Toon de nieuwste ${data.stukken.length}` : `Toon alle ${data.totaal}`}
          variant="accent-transparent"
          size="sm"
          onClick={() => setAlles(true)}
        />
      )}
    </DetailSection>
  );
}

/** Who has a role. How someone stands towards the node is only in the section "Betrokkenen". */
function Betrokkenen({ stakeholders, onShowAll }: { stakeholders: NodeStakeholder[]; onShowAll: () => void }) {
  if (stakeholders.length === 0) return null;
  const eigenaarFirst = [...stakeholders].sort((a, b) => Number(b.rol === 'eigenaar') - Number(a.rol === 'eigenaar'));
  return (
    <DetailSection title="Betrokkenen met een rol" count={stakeholders.length}>
      <nldd-list appearance="simple" accessible-label="Betrokkenen met een rol">
        {eigenaarFirst.slice(0, 5).map((s) => (
          <PersonRow key={s.id} person={s.person} role={STAKEHOLDER_ROL_LABELS[s.rol] ?? s.rol} />
        ))}
      </nldd-list>
      {stakeholders.length > 5 && (
        <NlddButton
          text={`Bekijk alle ${stakeholders.length} betrokkenen`}
          variant="accent-transparent"
          size="sm"
          onClick={onShowAll}
        />
      )}
    </DetailSection>
  );
}

/** What it is connected to besides the chain and the Kamerstukken, which stand above. */
function Verbindingen({ node, onShowAll }: { node: CorpusNode; onShowAll: () => void }) {
  const { data: alle } = useNodeNeighbors(node.id);
  const { data: keten = [] } = useKeten(node.id);
  const { hasPermission } = usePermissions();
  const { data: kamer } = useStukkenOver(node.id, hasPermission('parlementair:read'));
  const elders = new Set([...keten.map((n) => n.id), ...(kamer?.stukken ?? []).map((s) => s.node_id)]);
  const neighbors = alle?.filter((n) => !elders.has(n.id));
  const { nodeLabel } = useVocabulary();
  const { openNodeDetail } = useNodeDetail();
  if (!neighbors || neighbors.length === 0) return null;
  return (
    <DetailSection title={elders.size > 0 ? 'Andere verbindingen' : 'Verbindingen'} count={neighbors.length}>
      <RelatedItemsList
        items={neighbors.map((neighbor) => ({
          id: neighbor.id,
          label: neighbor.title,
          badge: { text: nodeLabel(neighbor.node_type), color: NODE_TYPE_COLORS[neighbor.node_type] ?? 'coolgray', dot: true },
          onClick: () => openNodeDetail(neighbor.id, node.title),
        }))}
        maxVisible={5}
        onShowAll={onShowAll}
        showAllLabel={`Bekijk alle ${neighbors.length} verbindingen`}
      />
    </DetailSection>
  );
}

function Taken({ node, stakeholders, onShowAll }: { node: CorpusNode; stakeholders: NodeStakeholder[]; onShowAll: () => void }) {
  const { data: tasks = [] } = useTasks({ node_id: node.id });
  const { hasPermission } = usePermissions();
  const { openTaskDetail } = useTaskDetail();
  const [creating, setCreating] = useState(false);
  const open = tasks.filter((t) => !isClosedTask(t));
  const done = tasks.filter((t) => t.status === TaskStatus.DONE).length;
  return (
    <DetailSection
      title="Taken"
      count={open.length}
      action={
        hasPermission('task:create') && (
          <NlddButton variant="neutral-transparent" size="sm" startIcon="plus" onClick={() => setCreating(true)} text="Toevoegen" accessibleLabel="Taak toevoegen" />
        )
      }
    >
      <RelatedItemsList
        items={open.map((task) => ({
          id: task.id,
          label: task.title,
          icon: task.status === TaskStatus.IN_PROGRESS
            ? <nldd-icon icon="clock" size="16" color="accent" aria-hidden="true" />
            : <nldd-icon icon="circle" size="16" aria-hidden="true" />,
          secondaryText: task.assignee?.naam,
          onClick: () => openTaskDetail(task.id, node.title),
        }))}
        maxVisible={5}
        onShowAll={onShowAll}
        showAllLabel={`Bekijk alle ${open.length} open taken`}
        emptyLabel="Geen open taken"
      />
      {done > 0 && (
        <nldd-text size="xs" color="secondary"><p>{done} afgerond</p></nldd-text>
      )}
      <TaskCreateForm
        open={creating}
        onClose={() => setCreating(false)}
        nodeId={node.id}
        stakeholderPersonIds={[...stakeholders]
          .sort((a, b) => Number(b.rol === 'eigenaar') - Number(a.rol === 'eigenaar'))
          .map((s) => s.person.id)}
      />
    </DetailSection>
  );
}

function Tags({ nodeId }: { nodeId: string }) {
  const { hasPermission } = usePermissions();
  const { data: nodeTags } = useNodeTags(nodeId);
  const { data: allTags } = useTags();
  const addTag = useAddTagToNode();
  const removeTag = useRemoveTagFromNode();
  const existingTagIds = new Set(nodeTags?.map((nt) => nt.tag.id) ?? []);
  return (
    <DetailSection title="Tags">
      <nldd-container layout="wrap" gap="6">
        {nodeTags?.map((nt) => (
          <NlddTagToken
            key={nt.id}
            text={nt.tag.name}
            onDismiss={
              hasPermission('tag:delete')
                ? () => removeTag.mutate({ nodeId, tagId: nt.tag.id })
                : undefined
            }
          />
        ))}
        {(!nodeTags || nodeTags.length === 0) && (
          <nldd-text size="xs" color="secondary"><p>Geen tags</p></nldd-text>
        )}
      </nldd-container>
      {/* Add tag: search existing or create a new one */}
      {hasPermission('tag:create') && (
        <CreatableSelect
          value=""
          onChange={(tagId) => {
            // Empty is the clear button.
            if (tagId) addTag.mutate({ nodeId, data: { tag_id: tagId } });
          }}
          options={(allTags ?? [])
            .filter((t) => !existingTagIds.has(t.id))
            .map((t) => ({ value: t.id, label: t.name }))}
          placeholder="Tag zoeken of toevoegen..."
          onCreate={async (text) => {
            addTag.mutate({ nodeId, data: { tag_name: text } });
            return null;
          }}
        />
      )}
    </DetailSection>
  );
}

/** What a bron has of its own: where it comes from, and the document. */
function Bron({ nodeId }: { nodeId: string }) {
  const { hasPermission } = usePermissions();
  const { showError } = useToast();
  const { data: bronDetail, refetch: refetchBronDetail } = useNodeBronDetail(nodeId, NodeType.BRON);
  const { data: bijlageInfo, refetch: refetchBijlage } = useNodeBijlage(nodeId, NodeType.BRON);
  const [showBijlageDeleteConfirm, setShowBijlageDeleteConfirm] = useState(false);
  const [bronEditing, setBronEditing] = useState(false);
  const [bronType, setBronType] = useState('');
  const [bronAuteur, setBronAuteur] = useState('');
  const [bronPublicatieDatum, setBronPublicatieDatum] = useState('');
  const [bronUrl, setBronUrl] = useState('');
  const [bijlageUploading, setBijlageUploading] = useState(false);

  return (
    <>
      {bronDetail && (
        <DetailSection
          title="Brongegevens"
          action={
            !bronEditing && hasPermission('node:update') && (
                <NlddActionText
                  text="Bewerken"
                  size="xs"
                  onClick={() => {
                    setBronType(bronDetail.type);
                    setBronAuteur(bronDetail.auteur ?? '');
                    setBronPublicatieDatum(bronDetail.publicatie_datum ?? '');
                    setBronUrl(bronDetail.url ?? '');
                    setBronEditing(true);
                  }}
                />
              )
          }
        >
          {bronEditing ? (
            <nldd-container gap="12">
              <Select
                label="Type"
                value={bronType}
                onChange={(e) => setBronType(e.target.value)}
                options={Object.entries(BRON_TYPE_LABELS).map(([value, label]) => ({ value, label }))}
              />
              <Input
                label="Auteur"
                type="text"
                value={bronAuteur}
                onChange={(e) => setBronAuteur(e.target.value)}
                placeholder="Naam auteur..."
              />
              <Input
                label="Publicatiedatum"
                type="date"
                value={bronPublicatieDatum}
                onChange={(e) => setBronPublicatieDatum(e.target.value)}
              />
              <Input
                label="URL"
                type="url"
                value={bronUrl}
                onChange={(e) => setBronUrl(e.target.value)}
                placeholder="https://..."
              />
              <nldd-container layout="row" gap="8">
                <NlddButton
                  size="sm"
                  onClick={async () => {
                    try {
                      await updateNodeBronDetail(nodeId, {
                        type: bronType,
                        auteur: bronAuteur || null,
                        publicatie_datum: bronPublicatieDatum || null,
                        url: bronUrl || null,
                      });
                      setBronEditing(false);
                      refetchBronDetail();
                    } catch (err) {
                      console.error('Fout bij opslaan brongegevens:', err);
                      showError('Brongegevens opslaan is niet gelukt. Probeer het opnieuw.');
                    }
                  }}
                  text="Bewaar"
                />
                <NlddButton variant="secondary" size="sm" onClick={() => setBronEditing(false)} text="Annuleer" />
              </nldd-container>
            </nldd-container>
          ) : (
            <DetailMetadataGrid
              items={[
                { label: 'Type', value: BRON_TYPE_LABELS[bronDetail.type] ?? bronDetail.type },
                { label: 'Auteur', value: bronDetail.auteur },
                {
                  label: 'Publicatiedatum',
                  value: bronDetail.publicatie_datum ? formatDateLong(bronDetail.publicatie_datum) : undefined,
                },
                {
                  label: 'URL',
                  value: bronDetail.url ? (
                    bronDetail.url.startsWith('http://') || bronDetail.url.startsWith('https://') ? (
                      <nldd-link href={bronDetail.url} target="_blank" text={bronDetail.url} start-icon="external-link" />
                    ) : (
                      <nldd-text size="md" color="secondary"><p>{bronDetail.url}</p></nldd-text>
                    )
                  ) : undefined,
                },
              ]}
            />
          )}
        </DetailSection>
      )}
      <DetailSection title="Bijlage">
        {bijlageInfo ? (
          <nldd-list appearance="box-tinted" dividers="never">
            <nldd-list-item>
              <nldd-icon-cell icon="file-text" />
              <nldd-spacer-cell size="8" />
              <nldd-title-cell
                text={bijlageInfo.bestandsnaam}
                color={!bijlageInfo.bestand_beschikbaar ? 'critical' : undefined}
                overline={
                  !bijlageInfo.bestand_beschikbaar
                    ? 'Het bestand is er niet meer'
                    : bestandsgrootte(bijlageInfo.bestandsgrootte)
                }
              />
              {bijlageInfo.bestand_beschikbaar && (
                <nldd-cell>
                  <NlddIconButton
                    icon="download"
                    variant="neutral-transparent"
                    size="sm"
                    accessibleLabel="Downloaden"
                    onClick={() => window.open(getBijlageDownloadUrl(nodeId), '_blank')}
                  />
                </nldd-cell>
              )}
              {hasPermission('node:update') && (
                <nldd-cell>
                  <NlddIconButton
                    icon="trash"
                    variant="critical-transparent"
                    size="sm"
                    accessibleLabel="Verwijderen"
                    onClick={() => setShowBijlageDeleteConfirm(true)}
                  />
                </nldd-cell>
              )}
            </nldd-list-item>
          </nldd-list>
        ) : !hasPermission('node:update') ? (
          <nldd-text size="xs" color="secondary"><p>Geen bijlage</p></nldd-text>
        ) : (
          <FileUpload
            accept=".pdf,.doc,.docx,.odt,.txt,.png,.jpg,.jpeg"
            disabled={bijlageUploading}
            label={bijlageUploading ? 'Uploaden...' : 'Sleep een bestand hierheen of klik om te uploaden (PDF, Word, ODT, TXT, PNG, JPEG, max. 20 MB)'}
            onFileSelect={async (file) => {
              setBijlageUploading(true);
              try {
                await uploadBijlage(nodeId, file);
                refetchBijlage();
              } catch (err) {
                const msg = err instanceof Error ? err.message : 'probeer het opnieuw';
                showError(`Uploaden is niet gelukt: ${msg}`);
              } finally {
                setBijlageUploading(false);
              }
            }}
          />
        )}
      </DetailSection>

      <ConfirmDialog
        open={showBijlageDeleteConfirm}
        onClose={() => setShowBijlageDeleteConfirm(false)}
        onConfirm={async () => {
          try {
            await deleteBijlage(nodeId);
            refetchBijlage();
            setShowBijlageDeleteConfirm(false);
          } catch {
            showError('Bijlage verwijderen is niet gelukt.');
          }
        }}
        title="Bijlage verwijderen"
        confirmLabel="Verwijder bijlage"
        cancelLabel="Behoud bijlage"
        variant="danger"
      >
        <nldd-rich-text>
          <p>Weet je zeker dat je de bijlage <strong>{bijlageInfo?.bestandsnaam}</strong> wilt verwijderen?</p>
        </nldd-rich-text>
      </ConfirmDialog>
    </>
  );
}
