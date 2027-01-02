import { useNodeFinancieel, useNodeOpdrachten } from '@/hooks/useOpdrachten';
import {
  OPDRACHT_STATUS_LABELS,
  OPDRACHT_STATUS_COLORS,
  OpdrachtStatus,
} from '@/types';
import { usePermissions } from '@/hooks/usePermissions';
import { Badge } from '@/components/common/Badge';
import { DetailSection } from '@/components/common/DetailSection';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { formatCurrency, calculateUtilization, formatPercentage } from '@/utils/format';
import { useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { useOpdrachtCreate } from '@/contexts/OpdrachtCreateContext';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddListItemButton } from '@/components/nldd/NlddLink';

interface FinancieelOverzichtPanelProps {
  nodeId: string;
  nodeType: string;
}

const TITEL = 'Financieel overzicht';

/** The section with the money of a node. Without opdrachten only the way to add one, for whoever may. */
export function FinancieelOverzichtPanel({ nodeId, nodeType }: FinancieelOverzichtPanelProps) {
  const { data: overzicht, isLoading: loadingOverzicht } = useNodeFinancieel(nodeId);
  const { data: opdrachten = [], isLoading: loadingOpdrachten } = useNodeOpdrachten(nodeId);
  const { openOpdrachtDetail } = useOpdrachtDetail();
  const { openOpdrachtCreate } = useOpdrachtCreate();
  const { hasPermission } = usePermissions();

  if (loadingOverzicht || loadingOpdrachten) {
    return <DetailSection title={TITEL}><LoadingSpinner text="Laden..." /></DetailSection>;
  }

  const nieuweOpdracht = nodeType === 'instrument' && hasPermission('opdracht:create') && (
    <NlddButton
      variant="secondary"
      size="sm"
      startIcon="plus"
      onClick={() => openOpdrachtCreate({ instrument_id: nodeId })}
      text="Nieuwe opdracht"
    />
  );

  if (!overzicht || overzicht.per_jaar.length === 0) {
    return nieuweOpdracht ? (
      <DetailSection title={TITEL}>
        <nldd-container layout="row">{nieuweOpdracht}</nldd-container>
      </DetailSection>
    ) : null;
  }

  return (
    <DetailSection title={TITEL}>
      <nldd-container gap="16">
        {/* Summary */}
        <nldd-collection layout="grid" item-min-width="200px" gap="12">
          <nldd-card background="tinted">
            <nldd-container padding="12" gap="2">
              <nldd-text size="xs" color="secondary"><p>Totaal budget, alle jaren</p></nldd-text>
              <nldd-text size="lg" weight="bold"><p>{formatCurrency(overzicht.totaal_budget)}</p></nldd-text>
            </nldd-container>
          </nldd-card>
          <nldd-card background="tinted">
            <nldd-container padding="12" gap="2">
              <nldd-text size="xs" color="secondary"><p>Totaal gerealiseerd, alle jaren</p></nldd-text>
              <nldd-text size="lg" weight="bold"><p>{formatCurrency(overzicht.totaal_gerealiseerd)}</p></nldd-text>
            </nldd-container>
          </nldd-card>
          <nldd-card background="tinted">
            <nldd-container padding="12" gap="2">
              <nldd-text size="xs" color="secondary"><p>Uitnutting, alle jaren</p></nldd-text>
              <nldd-text size="lg" weight="bold">
                <p>{overzicht.uitnutting_percentage != null ? formatPercentage(overzicht.uitnutting_percentage) : '-'}</p>
              </nldd-text>
              {overzicht.uitnutting_percentage != null && (
                <nldd-progress-bar
                  value={Math.min(overzicht.uitnutting_percentage, 100)}
                  max={100}
                  thickness="sm"
                  value-display="none"
                />
              )}
            </nldd-container>
          </nldd-card>
        </nldd-collection>

        {/* Per year breakdown */}
        <nldd-container gap="8">
          <nldd-title size="display-6"><h4>Per begrotingsjaar</h4></nldd-title>
          <nldd-table
            columns="minmax(80px,1fr) minmax(100px,1fr) minmax(100px,1fr) minmax(100px,1fr) minmax(100px,1fr)"
            sm-columns="52px 1fr 1fr"
            accessible-label="Financieel overzicht per begrotingsjaar"
          >
            <nldd-table-row slot="header">
              <nldd-text-cell text="Jaar" />
              <nldd-text-cell text="Budget" horizontal-alignment="right" />
              <nldd-text-cell text="Gerealiseerd" horizontal-alignment="right" />
              <nldd-text-cell text="Uitnutting" horizontal-alignment="right" hide-below="md" />
              <nldd-text-cell text="Opdrachten" horizontal-alignment="right" hide-below="md" />
            </nldd-table-row>
            {overzicht.per_jaar.map((j) => {
              const uitn = calculateUtilization(j.budget, j.gerealiseerd);
              return (
                <nldd-table-row key={j.begrotingsjaar}>
                  <nldd-text-cell text={String(j.begrotingsjaar)} />
                  <nldd-text-cell text={formatCurrency(j.budget)} horizontal-alignment="right" />
                  <nldd-text-cell text={formatCurrency(j.gerealiseerd)} horizontal-alignment="right" />
                  <nldd-text-cell text={uitn != null ? formatPercentage(uitn) : '-'} horizontal-alignment="right" hide-below="md" />
                  <nldd-text-cell text={String(j.opdracht_count)} color="secondary" horizontal-alignment="right" hide-below="md" />
                </nldd-table-row>
              );
            })}
          </nldd-table>
          <nldd-text size="xs" color="secondary">
            <p>Het budget van een geannuleerde opdracht telt niet mee, wat eraan is uitgegeven wel.</p>
          </nldd-text>
        </nldd-container>

        {/* Opdrachten list */}
        <nldd-container gap="8">
          <nldd-container layout="row" gap="8" vertical-alignment="center">
            <nldd-title size="display-6"><h4>Opdrachten</h4></nldd-title>
            <nldd-spacer direction="horizontal" size="flexible" />
            {nieuweOpdracht}
          </nldd-container>
          {opdrachten.length > 0 ? (
            <nldd-list appearance="box-tinted" dividers="always">
              {opdrachten.map((o) => (
                <NlddListItemButton key={o.id} onClick={() => openOpdrachtDetail(o.id)}>
                  <nldd-title-cell
                    text={o.titel}
                    overline={`${o.begrotingsjaar} · ${o.opdrachtnemer?.afkorting || o.opdrachtnemer?.naam || '-'}`}
                  />
                  <nldd-text-cell width="fit-content" text={formatCurrency(o.budget)} />
                  <nldd-cell width="fit-content">
                    <Badge color={OPDRACHT_STATUS_COLORS[o.status as OpdrachtStatus] || 'coolgray'}>
                      {OPDRACHT_STATUS_LABELS[o.status as OpdrachtStatus] || o.status}
                    </Badge>
                  </nldd-cell>
                </NlddListItemButton>
              ))}
            </nldd-list>
          ) : (
            <nldd-text size="sm" color="secondary"><p>
              {nodeType === 'instrument'
                ? 'Nog geen opdrachten voor dit instrument.'
                : 'Geen opdrachten rechtstreeks aan dit onderwerp. De bedragen hierboven komen van de verbonden instrumenten.'}
            </p></nldd-text>
          )}
        </nldd-container>
      </nldd-container>
    </DetailSection>
  );
}
