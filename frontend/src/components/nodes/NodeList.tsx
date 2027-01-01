import { useMemo } from 'react';
import { NodeCard } from './NodeCard';
import { NodeRow } from './NodeRow';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { ResultCount } from '@/components/common/FilterOptions';
import { MeerTonen } from '@/components/common/MeerTonen';
import { useNodes } from '@/hooks/useNodes';
import { useFirstRows } from '@/hooks/useFirstRows';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { NodeType } from '@/types';

interface NodeListProps {
  enabledNodeTypes: Set<NodeType>;
  searchQuery: string;
}

export function NodeList({ enabledNodeTypes, searchQuery }: NodeListProps) {
  const { data: nodes, isLoading, error, refetch } = useNodes();
  const isPhone = useIsPhone();

  const filteredNodes = useMemo(() => {
    if (!nodes) return undefined;
    const q = searchQuery.toLowerCase();
    return nodes.filter(
      (node) =>
        enabledNodeTypes.has(node.node_type) &&
        (!q || node.title.toLowerCase().includes(q) || node.description?.toLowerCase().includes(q)),
    );
  }, [nodes, enabledNodeTypes, searchQuery]);

  const { shown: zichtbaar, hasMore, auto, showMore } = useFirstRows(filteredNodes ?? []);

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
      ) : zichtbaar.length > 0 ? isPhone ? (
        <nldd-list appearance="box-base" accessible-label="Onderwerpen in het beleid">
          {zichtbaar.map((node) => (
            <NodeRow key={node.id} node={node} />
          ))}
        </nldd-list>
      ) : (
        <nldd-container layout="grid" gap="16">
          {zichtbaar.map((node) => (
            <NodeCard key={node.id} node={node} />
          ))}
        </nldd-container>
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
      {filteredNodes && hasMore && (
        <MeerTonen
          zichtbaar={zichtbaar.length}
          totaal={filteredNodes.length}
          wat="onderwerpen"
          auto={auto}
          onMeer={showMore}
        />
      )}
    </nldd-container>
  );
}
