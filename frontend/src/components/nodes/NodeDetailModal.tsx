import { useState } from 'react';
import { Badge } from '@/components/common/Badge';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DetailModalFooter } from '@/components/common/DetailModalFooter';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';
import { SectionTabs } from '@/components/common/SectionTabs';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { NlddButton } from '@/components/nldd/NlddButton';
import { TaskView } from '@/components/tasks/TaskView';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard';
import { useDeleteNode, useNode, useNodeNeighbors, useNodeParlementairItem } from '@/hooks/useNodes';
import { usePermissions } from '@/hooks/usePermissions';
import { useRecent } from '@/hooks/useRecent';
import { useTasks } from '@/hooks/useTasks';
import { NODE_STATUS_LABELS, NODE_TYPE_LABELS, NodeStatus, type CorpusNode } from '@/types';
import { siteNaam } from '@/utils/links';
import { NODE_TABS, nodeLink, type NodeTab } from '@/utils/nodeTabs';
import { EdgeList } from './EdgeList';
import { NodeBetrokkenen } from './NodeBetrokkenen';
import { NodeEditForm } from './NodeEditForm';
import { NodeGeschiedenis } from './NodeGeschiedenis';
import { NodeOverzicht } from './NodeOverzicht';

interface NodeDetailModalProps {
  nodeId: string | null;
  open: boolean;
  /** The section a link asks for. */
  startTab?: NodeTab;
  /** What it was opened from. */
  backLabel?: string;
  onBack?: () => void;
  onClose: () => void;
}

/**
 * A node, in a window on the right like a lead, a task and an opdracht. This is
 * the only place a node opens: `/nodes/<id>` goes here too (`NodeRedirect`).
 */
export function NodeDetailModal({ nodeId, open, startTab = 'overview', backLabel, onBack, onClose }: NodeDetailModalProps) {
  const { data: node, isLoading } = useNode(nodeId ?? undefined);
  const { data: parlementairItem } = useNodeParlementairItem(nodeId ?? undefined, node?.node_type);
  const { nodeLabel } = useVocabulary();
  const { canDeleteOf, hasPermission } = usePermissions();
  const { copied, copy } = useCopyToClipboard();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Per node, so that the way back from a connected one leads to the same section.
  const [tabs, setTabs] = useState<Record<string, NodeTab>>({});
  if (!open && Object.keys(tabs).length > 0) setTabs({});
  useRecent(`/nodes/${nodeId}`, node?.title, node ? NODE_TYPE_LABELS[node.node_type] : '');

  if (!open || !nodeId) return null;

  const tab = tabs[nodeId] ?? startTab;
  const showTab = (next: NodeTab) => setTabs((prev) => ({ ...prev, [nodeId]: next }));
  const status = node?.status && node.status !== NodeStatus.ACTIEF ? node.status : null;

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={isLoading ? 'Laden...' : node?.title ?? 'Onderwerp niet gevonden'}
        size="xl"
        entityLabel={node ? nodeLabel(node.node_type) : undefined}
        placement="right"
        largeTitle
        titleTags={
          (status || parlementairItem?.document_url) && (
            <>
              {status && <Badge color="coolgray">{NODE_STATUS_LABELS[status as NodeStatus] ?? status}</Badge>}
              {parlementairItem?.document_url && (
                <nldd-link
                  href={parlementairItem.document_url}
                  target="_blank"
                  text={`Bekijk op ${siteNaam(parlementairItem.document_url)}`}
                  start-icon="external-link"
                />
              )}
            </>
          )
        }
        toolbar={
          node && (
            <NlddIconButton
              slot="toolbar"
              icon={copied ? 'check-mark' : 'link'}
              accessibleLabel={copied ? 'Link gekopieerd' : 'Kopieer link'}
              onClick={() => void copy(window.location.origin + nodeLink(nodeId, tab))}
            />
          )
        }
        backLabel={backLabel}
        onBack={backLabel ? onBack : undefined}
        footer={
          node && (
            <DetailModalFooter
              onDelete={
                canDeleteOf('node', node.created_by_id, node.organisatie_eenheid_id) ? () => setDeleting(true) : undefined
              }
              actions={
                hasPermission('node:update') && (
                  <NlddButton variant="secondary" startIcon="pencil" onClick={() => setEditing(true)} text="Bewerken" />
                )
              }
            />
          )
        }
      >
        {isLoading ? (
          <LoadingSpinner padding="32" />
        ) : !node ? (
          <EmptyState title="Onderwerp niet gevonden" description="Het gevraagde onderwerp bestaat niet of is verwijderd." />
        ) : (
          <nldd-container gap="24" key={nodeId}>
            <SectionTabs value={tab} options={[...NODE_TABS]} onChange={showTab} accessibleLabel="Onderdelen van het onderwerp" />
            {tab === 'overview' && <NodeOverzicht node={node} onShowTab={showTab} />}
            {tab === 'connections' && <EdgeList nodeId={nodeId} nodeType={node.node_type} nodeTitle={node.title} />}
            {tab === 'stakeholders' && <NodeBetrokkenen nodeId={nodeId} />}
            {tab === 'tasks' && <Taken node={node} />}
            {tab === 'activity' && <NodeGeschiedenis nodeId={nodeId} />}
          </nldd-container>
        )}
      </Modal>

      {node && editing && <NodeEditForm open onClose={() => setEditing(false)} node={node} />}
      {node && <DeleteNode node={node} open={deleting} onClose={() => setDeleting(false)} onDeleted={onClose} />}
    </>
  );
}

function Taken({ node }: { node: CorpusNode }) {
  const { data: tasks } = useTasks({ node_id: node.id });
  return <TaskView tasks={tasks ?? []} defaultNodeId={node.id} parentLabel={node.title} />;
}

interface DeleteNodeProps {
  node: CorpusNode;
  open: boolean;
  onClose: () => void;
  onDeleted: () => void;
}

function DeleteNode({ node, open, onClose, onDeleted }: DeleteNodeProps) {
  const deleteNode = useDeleteNode();
  const { data: neighbors = [] } = useNodeNeighbors(node.id);
  const { data: tasks = [] } = useTasks({ node_id: node.id });

  const confirm = async () => {
    try {
      await deleteNode.mutateAsync(node.id);
    } catch {
      onClose(); // useDeleteNode said why
      return;
    }
    onClose();
    onDeleted();
  };

  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={confirm}
      title="Onderwerp verwijderen"
      confirmLabel="Verwijder onderwerp"
      cancelLabel="Behoud onderwerp"
      variant="danger"
      loading={deleteNode.isPending}
    >
      <nldd-rich-text>
        <p>Weet je zeker dat je <strong>{node.title}</strong> wilt verwijderen?</p>
        {(neighbors.length > 0 || tasks.length > 0) && (
          <ul>
            {neighbors.length > 0 && <li>{neighbors.length === 1 ? '1 verbinding wordt' : `${neighbors.length} verbindingen worden`} verwijderd</li>}
            {tasks.length > 0 && <li>{tasks.length === 1 ? '1 gekoppelde taak wordt' : `${tasks.length} gekoppelde taken worden`} verwijderd</li>}
          </ul>
        )}
      </nldd-rich-text>
    </ConfirmDialog>
  );
}
