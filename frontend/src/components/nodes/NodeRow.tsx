import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { Badge } from '@/components/common/Badge';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { NODE_STATUS_LABELS, NODE_TYPE_COLORS, NodeStatus, type CorpusNode } from '@/types';
import { formatDateShort } from '@/utils/dates';

/** A node in the corpus list on a phone, where `NodeCard` takes a third of the screen. */
export function NodeRow({ node }: { node: CorpusNode }) {
  const { openNodeDetail } = useNodeDetail();
  const { nodeLabel } = useVocabulary();
  const details = [
    node.status && node.status !== NodeStatus.ACTIEF ? (NODE_STATUS_LABELS[node.status as NodeStatus] ?? node.status) : null,
    node.beleidskompas_progress
      ? `Beleidskompas ${node.beleidskompas_progress.completed_steps}/${node.beleidskompas_progress.total_steps}`
      : null,
    formatDateShort(node.updated_at ?? node.created_at),
  ].filter(Boolean);

  return (
    <NlddListItemButton
      onClick={() => openNodeDetail(node.id)}
    >
      <nldd-text-cell text={node.title}>
        <p slot="supporting-text">
          <Badge color={NODE_TYPE_COLORS[node.node_type]} dot>{nodeLabel(node.node_type)}</Badge>{' '}
          {details.join(' · ')}
        </p>
      </nldd-text-cell>
      <nldd-spacer-cell size="8" />
      <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
    </NlddListItemButton>
  );
}
