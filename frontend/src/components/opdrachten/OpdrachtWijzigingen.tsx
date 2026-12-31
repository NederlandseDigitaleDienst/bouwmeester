import { DetailSection } from '@/components/common/DetailSection';
import { useOpdrachtWijzigingen } from '@/hooks/useOpdrachten';
import { formatDateTimeShort } from '@/utils/dates';
import { wijzigingTekst } from '@/utils/bedragen';

/** Every change of an amount, the year or the status, with who made it. */
export function OpdrachtWijzigingen({ opdrachtId }: { opdrachtId: string }) {
  const { data = [] } = useOpdrachtWijzigingen(opdrachtId);
  if (data.length === 0) return null;
  return (
    <DetailSection title="Wijzigingen in bedragen" count={data.length}>
      <nldd-list appearance="box-tinted" dividers="always" accessible-label="Wijzigingen in bedragen">
        {data.map((w, i) => (
          <nldd-list-item key={`${w.created_at}-${i}`}>
            <nldd-text-cell
              overline={`${formatDateTimeShort(w.created_at)} · ${w.bron === 'fcc' ? 'FCC-import' : w.door || 'Onbekend'}`}
              text={wijzigingTekst(w.wijzigingen).join(' · ')}
            />
          </nldd-list-item>
        ))}
      </nldd-list>
    </DetailSection>
  );
}
