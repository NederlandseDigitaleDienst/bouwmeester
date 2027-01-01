import { useMemo } from 'react';
import { NodeRow } from './NodeRow';
import { Lijst } from '@/components/common/LijstRij';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { ResultCount } from '@/components/common/FilterOptions';
import { useNodes } from '@/hooks/useNodes';
import { NodeType } from '@/types';

interface NodeListProps {
  enabledNodeTypes: Set<NodeType>;
  searchQuery: string;
}

export function NodeList({ enabledNodeTypes, searchQuery }: NodeListProps) {
  const { data: nodes, isLoading, error, refetch } = useNodes();

  const filteredNodes = useMemo(() => {
    if (!nodes) return undefined;
    const q = searchQuery.toLowerCase();
    return nodes.filter(
      (node) =>
        enabledNodeTypes.has(node.node_type) &&
        (!q || node.title.toLowerCase().includes(q) || node.description?.toLowerCase().includes(q)),
    );
  }, [nodes, enabledNodeTypes, searchQuery]);

  if (error) {
    return <LoadError what="De onderwerpen" onRetry={refetch} />;
  }

  return (
    <nldd-container gap="16">
      {filteredNodes && (!!searchQuery || filteredNodes.length < (nodes?.length ?? 0)) && (
        <ResultCount text={filteredNodes.length === 1 ? '1 onderwerp' : `${filteredNodes.length} onderwerpen`} />
      )}
      {isLoading ? (
        <LoadingSpinner padding="48" />
      ) : filteredNodes && filteredNodes.length > 0 ? (
        <Lijst rijen={filteredNodes} wat="onderwerpen" label="Onderwerpen in het beleid">
          {(node) => <NodeRow key={node.id} node={node} />}
        </Lijst>
      ) : (
        <EmptyState
          icon="magnifier"
          title="Geen onderwerpen gevonden"
          description={
            searchQuery
              ? `Geen resultaten voor "${searchQuery}". Pas de zoekterm of filter aan.`
              : 'Er zijn nog geen onderwerpen van dit type. Maak een nieuw onderwerp aan.'
          }
        />
      )}
    </nldd-container>
  );
}
