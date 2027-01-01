import { useNodeStatusHistory, useNodeTitleHistory } from '@/hooks/useNodes';
import { DetailSection } from '@/components/common/DetailSection';
import { NODE_STATUS_LABELS, type NodeStatus } from '@/types';
import { formatDateShort, periodeTekst } from '@/utils/dates';

interface HistoryRecord {
  id: string;
  text: string;
  geldig_van: string;
  geldig_tot?: string | null;
}

/** Closed on the day the next one starts, so "tot" and not "t/m". */
const period = ({ geldig_van, geldig_tot }: HistoryRecord) =>
  geldig_tot ? `${formatDateShort(geldig_van)} tot ${formatDateShort(geldig_tot)}` : periodeTekst(geldig_van);

function positionOf(index: number, length: number): 'only' | 'first' | 'last' | 'between' {
  if (length === 1) return 'only';
  if (index === 0) return 'first';
  return index === length - 1 ? 'last' : 'between';
}

function History({ title, records, empty }: { title: string; records: HistoryRecord[]; empty: string }) {
  return (
    <DetailSection title={title}>
      {records.length > 0 ? (
        <nldd-list dividers="never" accessible-label={title}>
          {records.map((record, index) => (
            <nldd-list-item key={record.id}>
              <nldd-step-cell
                status={record.geldig_tot ? 'past' : 'current'}
                direction="up"
                position={positionOf(index, records.length)}
              />
              <nldd-spacer-cell size="8" />
              <nldd-text-cell text={record.text} supporting-text={period(record)} />
            </nldd-list-item>
          ))}
        </nldd-list>
      ) : (
        <nldd-text size="sm" color="secondary"><p>{empty}</p></nldd-text>
      )}
    </DetailSection>
  );
}

/** The section "Activiteit" of a node: its earlier titles and statuses. */
export function NodeGeschiedenis({ nodeId }: { nodeId: string }) {
  const { data: titles } = useNodeTitleHistory(nodeId);
  const { data: statuses } = useNodeStatusHistory(nodeId);
  return (
    <nldd-container gap="24">
      <History
        title="Titelgeschiedenis"
        records={(titles ?? []).map((r) => ({ ...r, text: r.title }))}
        empty="Geen titelgeschiedenis beschikbaar."
      />
      <History
        title="Statusgeschiedenis"
        records={(statuses ?? []).map((r) => ({ ...r, text: NODE_STATUS_LABELS[r.status as NodeStatus] ?? r.status }))}
        empty="Geen statusgeschiedenis beschikbaar."
      />
    </nldd-container>
  );
}
