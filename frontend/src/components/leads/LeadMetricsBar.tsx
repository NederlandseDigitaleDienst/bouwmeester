import { useLeadMetrics } from '@/hooks/useLeads';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import { leadColumnTagColor } from './stageColors';

export function LeadMetricsBar({ initiatiefId, perFase = true }: {
  initiatiefId?: string;
  /** Off where the columns themselves show how many there are. */
  perFase?: boolean;
}) {
  const { data: metrics } = useLeadMetrics(initiatiefId);

  const { columns } = useLeadColumns(initiatiefId);

  if (!metrics) return null;

  return (
    <nldd-container layout="wrap" gap="8" vertical-alignment="center">
      <nldd-text size="sm" weight="medium">
        <p>{metrics.total} {metrics.total === 1 ? 'lead' : 'leads'}</p>
      </nldd-text>

      {perFase && [...columns].sort((a, b) => a.sort_order - b.sort_order).map((kolom) => {
        const count = metrics.by_stage[kolom.slug] ?? 0;
        if (count === 0) return null;
        return (
          <nldd-tag key={kolom.slug} color={leadColumnTagColor(kolom.color)} size="sm" text={`${kolom.name}: ${count}`} />
        );
      })}

      {metrics.stale_count > 0 && (
        <nldd-tag
          color="critical"
          size="sm"
          icon="exclamation-triangle"
          text={`${metrics.stale_count} inactief`}
        />
      )}
    </nldd-container>
  );
}
