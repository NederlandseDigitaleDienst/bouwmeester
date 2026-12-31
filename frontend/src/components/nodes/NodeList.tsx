import { useMemo, useState } from 'react';
import { NodeCard } from './NodeCard';
import { NodeRow } from './NodeRow';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { ResultCount } from '@/components/common/FilterOptions';
import { MeerTonen } from '@/components/common/MeerTonen';
import { useNodes } from '@/hooks/useNodes';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { NodeType } from '@/types';

interface NodeListProps {
  enabledNodeTypes: Set<NodeType>;
  searchQuery: string;
}

/** How many nodes come on screen at a time; the rest waits behind a button. */
const STAP = 60;

export function NodeList({ enabledNodeTypes, searchQuery }: NodeListProps) {
  const { data: nodes, isLoading, error } = useNodes();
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

  const [aantal, setAantal] = useState(STAP);
  const zichtbaar = filteredNodes?.slice(0, aantal) ?? [];

  if (error) {
    return (
      <EmptyState
        title="Fout bij laden"
        description="Er is een fout opgetreden bij het laden van de nodes. Probeer het opnieuw."
      />
    );
  }

  return (
    <nldd-container gap="16">
      {filteredNodes && (!!searchQuery || filteredNodes.length < (nodes?.length ?? 0)) && (
        <ResultCount text={filteredNodes.length === 1 ? '1 node' : `${filteredNodes.length} nodes`} />
      )}
      {isLoading ? (
        <LoadingSpinner padding="48" />
      ) : zichtbaar.length > 0 ? isPhone ? (
        <nldd-list appearance="box-base" accessible-label="Nodes in het corpus">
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
          title="Geen nodes gevonden"
          description={
            searchQuery
              ? `Geen resultaten voor "${searchQuery}". Pas de zoekterm of filter aan.`
              : 'Er zijn nog geen nodes van dit type. Maak een nieuwe node aan.'
          }
        />
      )}
      {filteredNodes && filteredNodes.length > zichtbaar.length && (
        <MeerTonen
          zichtbaar={zichtbaar.length}
          totaal={filteredNodes.length}
          wat="nodes"
          onMeer={() => setAantal((n) => n + STAP)}
        />
      )}
    </nldd-container>
  );
}
