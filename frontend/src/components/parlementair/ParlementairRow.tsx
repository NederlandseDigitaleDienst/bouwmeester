import { Badge } from '@/components/common/Badge';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import {
  PARLEMENTAIR_ITEM_STATUS_COLORS,
  PARLEMENTAIR_ITEM_STATUS_LABELS,
  PARLEMENTAIR_TYPE_COLORS,
  PARLEMENTAIR_TYPE_LABELS,
  type ParlementairItem,
} from '@/types';
import { formatDateShort } from '@/utils/dates';

/** A kamerstuk in the list on a phone; the review itself opens in a sheet. */
export function ParlementairRow({
  item,
  showStatus,
  onOpen,
}: {
  item: ParlementairItem;
  /** Only where the list mixes them: under a status tab it says the same on every row. */
  showStatus: boolean;
  onOpen: () => void;
}) {
  const pending = (item.suggested_edges ?? []).filter((edge) => edge.status === 'pending').length;
  const details = [
    item.zaak_nummer,
    item.datum ? formatDateShort(item.datum) : null,
    item.deadline ? `deadline ${formatDateShort(item.deadline)}` : null,
    pending > 0 ? `${pending} te beoordelen` : null,
  ].filter(Boolean);
  return (
    <NlddListItemButton onClick={onOpen}>
      <nldd-text-cell text={item.onderwerp} supporting-text={details.join(' · ')}>
        <p slot="overline">
          <nldd-container layout="row" width="fit-content" gap="4">
            <Badge color={PARLEMENTAIR_TYPE_COLORS[item.type] ?? 'coolgray'}>
              {PARLEMENTAIR_TYPE_LABELS[item.type] ?? item.type}
            </Badge>
            {showStatus && (
              <Badge color={PARLEMENTAIR_ITEM_STATUS_COLORS[item.status]}>
                {PARLEMENTAIR_ITEM_STATUS_LABELS[item.status]}
              </Badge>
            )}
          </nldd-container>
        </p>
      </nldd-text-cell>
      <nldd-spacer-cell size="8" />
      <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
    </NlddListItemButton>
  );
}
