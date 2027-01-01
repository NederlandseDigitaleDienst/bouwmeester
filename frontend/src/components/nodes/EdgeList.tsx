import { useRef, useState } from 'react';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { usePermissions } from '@/hooks/usePermissions';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Icon } from '@/components/nldd/Icon';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useNlddEvent } from '@/components/nldd/events';
import { AddEdgeForm } from './AddEdgeForm';
import { useEdges, useDeleteEdge } from '@/hooks/useEdges';
import { NODE_TYPE_COLORS } from '@/types';
import { richTextToPlain } from '@/utils/richtext';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { NlddButton } from '@/components/nldd/NlddButton';

/** An `nldd-list-item-segment[button]` with its click bridged to React. */
function ClickableSegment({
  onClick,
  width,
  children,
}: {
  onClick: () => void;
  width?: 'fit-content' | 'full';
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onClick);
  return (
    <nldd-list-item-segment ref={ref} button width={width}>
      {children}
    </nldd-list-item-segment>
  );
}

interface EdgeListProps {
  nodeId: string;
  nodeType?: string;
  /** Title of this node, for the way back from a connected one. */
  nodeTitle?: string;
}

export function EdgeList({ nodeId, nodeType, nodeTitle }: EdgeListProps) {
  const { openNodeDetail } = useNodeDetail();
  const { nodeLabel, nodeAltLabel, edgeLabel } = useVocabulary();
  const [showAddForm, setShowAddForm] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const { hasPermission } = usePermissions();
  const { data: edges = [], isLoading } = useEdges({ node_id: nodeId });
  const deleteEdge = useDeleteEdge();

  if (isLoading) {
    return <LoadingSpinner padding="32" />;
  }

  return (
    <nldd-container gap="16">
      <nldd-container layout="row" gap="8" vertical-alignment="center" horizontal-alignment="left">
        <nldd-title size="display-6"><h3>Verbindingen ({edges.length})</h3></nldd-title>
        <nldd-spacer direction="horizontal" size="flexible" />
        {hasPermission('edge:create') && (
          <NlddButton
            variant="neutral-transparent"
            size="sm"
            startIcon="plus"
            onClick={() => setShowAddForm(true)}
            text="Toevoegen"
            accessibleLabel="Verbinding toevoegen"
          />
        )}
      </nldd-container>

      {edges.length > 0 ? (
        <nldd-list appearance="box-tinted" dividers="always">
          {edges.map((edge) => {
            const connectedNode =
              edge.from_node_id === nodeId ? edge.to_node : edge.from_node;
            const direction = edge.from_node_id === nodeId ? 'outgoing' : 'incoming';

            return (
              <nldd-list-item key={edge.id}>
                <ClickableSegment
                  width="full"
                  onClick={() => connectedNode && openNodeDetail(connectedNode.id, nodeTitle)}
                >
                  <nldd-title-cell
                    overline={edgeLabel(edge.edge_type_id)}
                    text={connectedNode?.title ?? ''}
                    supporting-text={edge.description ? richTextToPlain(edge.description) : undefined}
                  >
                    <p slot="overline">
                      <nldd-container layout="row" width="fit-content" gap="8" vertical-alignment="center">
                        <Badge color="donkerblauw">{edgeLabel(edge.edge_type_id)}</Badge>
                        <Icon name={direction === 'incoming' ? 'arrow-left' : 'arrow-right'} size="xs" />
                        {connectedNode && (
                          <Badge color={NODE_TYPE_COLORS[connectedNode.node_type]} title={nodeAltLabel(connectedNode.node_type)}>
                            {nodeLabel(connectedNode.node_type)}
                          </Badge>
                        )}
                      </nldd-container>
                    </p>
                  </nldd-title-cell>
                </ClickableSegment>
                {hasPermission('edge:delete') && (
                  <nldd-list-item-segment width="fit-content">
                    <NlddIconButton
                      icon="trash"
                      variant="critical-transparent"
                      size="sm"
                      accessibleLabel="Verbinding verwijderen"
                      onClick={() => setConfirmDelete(edge.id)}
                    />
                  </nldd-list-item-segment>
                )}
              </nldd-list-item>
            );
          })}
        </nldd-list>
      ) : (
        <EmptyState
          title="Geen verbindingen"
          description="Dit onderwerp heeft nog geen verbindingen met andere onderwerpen."
          action={
            hasPermission('edge:create') && (
              <NlddButton
                variant="secondary"
                size="sm"
                onClick={() => setShowAddForm(true)}
                text="Eerste verbinding toevoegen"
              />
            )
          }
        />
      )}

      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (!confirmDelete) return;
          deleteEdge.mutate(confirmDelete, { onSettled: () => setConfirmDelete(null) });
        }}
        title="Verbinding verwijderen"
        confirmLabel="Verwijder verbinding"
        cancelLabel="Behoud verbinding"
        variant="danger"
        loading={deleteEdge.isPending}
      >
        Weet je zeker dat je deze verbinding wilt verwijderen? De onderwerpen zelf blijven bestaan.
      </ConfirmDialog>

      <AddEdgeForm
        open={showAddForm}
        onClose={() => setShowAddForm(false)}
        sourceNodeId={nodeId}
        sourceNodeType={nodeType}
      />
    </nldd-container>
  );
}
