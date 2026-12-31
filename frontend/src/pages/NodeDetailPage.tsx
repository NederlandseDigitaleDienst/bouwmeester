import { useParams } from 'react-router-dom';
import { NodeDetail } from '@/components/nodes/NodeDetail';
import { useNode } from '@/hooks/useNodes';
import { useRecent } from '@/hooks/useRecent';
import { NODE_TYPE_LABELS } from '@/types';

export function NodeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data: node } = useNode(id);
  useRecent(`/nodes/${id}`, node?.title, node ? NODE_TYPE_LABELS[node.node_type] : '');

  if (!id) {
    return null;
  }

  return <NodeDetail nodeId={id} />;
}
