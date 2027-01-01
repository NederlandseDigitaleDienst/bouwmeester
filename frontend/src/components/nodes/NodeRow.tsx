import { LijstRij } from '@/components/common/LijstRij';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { NODE_STATUS_LABELS, NODE_TYPE_COLORS, NodeStatus, NodeType, type CorpusNode } from '@/types';
import { formatDateShort } from '@/utils/dates';
import { formatCurrencyCompact } from '@/utils/format';
import { richTextToPlain } from '@/utils/richtext';
import { kort } from '@/utils/tekst';

/** One onderwerp in a list. */
export function NodeRow({ node }: { node: CorpusNode }) {
  const { openNodeDetail } = useNodeDetail();
  const { nodeLabel, nodeAltLabel } = useVocabulary();
  const budget = node.financieel_summary;
  const kompas = node.node_type === NodeType.DOSSIER ? node.beleidskompas_progress : null;

  return (
    <LijstRij
      titel={node.title}
      onOpen={() => openNodeDetail(node.id)}
      soort={{ tekst: nodeLabel(node.node_type), kleur: NODE_TYPE_COLORS[node.node_type], title: nodeAltLabel(node.node_type) }}
      feiten={[
        node.edge_count != null && `${node.edge_count} ${node.edge_count === 1 ? 'verbinding' : 'verbindingen'}`,
        budget && budget.totaal_budget > 0 && `${formatCurrencyCompact(budget.totaal_budget)} in ${budget.begrotingsjaar}`,
        kompas && `Beleidskompas ${kompas.completed_steps}/${kompas.total_steps}`,
      ]}
      tekst={kort(richTextToPlain(node.description), 100)}
      // "Actief" on every row says nothing.
      status={node.status && node.status !== NodeStatus.ACTIEF
        ? { tekst: NODE_STATUS_LABELS[node.status as NodeStatus] ?? node.status }
        : null}
      datum={{ tekst: formatDateShort(node.updated_at ?? node.created_at) }}
    />
  );
}
