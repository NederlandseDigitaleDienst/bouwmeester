import { LijstRij } from '@/components/common/LijstRij';
import {
  PARLEMENTAIR_ITEM_STATUS_COLORS,
  PARLEMENTAIR_ITEM_STATUS_LABELS,
  PARLEMENTAIR_TYPE_COLORS,
  PARLEMENTAIR_TYPE_LABELS,
  type ParlementairItem,
} from '@/types';
import { formatDateShort } from '@/utils/dates';

/** A Kamerstuk in the list; the review itself opens in a window. */
export function ParlementairRow({
  item,
  showStatus,
  huidig,
  onOpen,
}: {
  item: ParlementairItem;
  /** Only where the list mixes them: with one status chosen it says the same on every row. */
  showStatus: boolean;
  huidig?: boolean;
  onOpen: () => void;
}) {
  const pending = (item.suggested_edges ?? []).filter((edge) => edge.status === 'pending').length;
  return (
    <LijstRij
      titel={item.onderwerp}
      to={`/parlementair?item=${item.id}`}
      onOpen={onOpen}
      huidig={huidig}
      soort={{ tekst: PARLEMENTAIR_TYPE_LABELS[item.type] ?? item.type, kleur: PARLEMENTAIR_TYPE_COLORS[item.type] ?? 'coolgray' }}
      feiten={[
        item.zaak_nummer,
        item.deadline && `deadline ${formatDateShort(item.deadline)}`,
        pending > 0 && `${pending} te beoordelen`,
      ]}
      tekst={item.titel !== item.onderwerp ? item.titel : null}
      status={showStatus
        ? { tekst: PARLEMENTAIR_ITEM_STATUS_LABELS[item.status], kleur: PARLEMENTAIR_ITEM_STATUS_COLORS[item.status] }
        : undefined}
      datum={item.datum ? { tekst: formatDateShort(item.datum) } : null}
    />
  );
}
