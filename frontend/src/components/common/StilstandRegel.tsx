import { formatDateShort, isOverdue } from '@/utils/dates';
import { kort } from '@/utils/tekst';
import { UITKOMST_LABELS, type StilstandDoor, type Uitkomst } from '@/types';
import { stilstandLabel, type StilstandSoort } from './stilstand';

interface Props {
  soort: StilstandSoort;
  door?: StilstandDoor | null;
  reden?: string | null;
  verwachtTerug?: string | null;
  faseNaam?: string;
  /** Alleen bij een gesloten lead: wat eruit kwam. */
  uitkomst?: Uitkomst | null;
}

/**
 * Op een kaartje in de koelkast of bij Afgewezen, op beide borden: wiens
 * keuze het was, waarom, en bij de koelkast wanneer hij er naar verwachting
 * uit komt. Is die datum voorbij, dan zegt het kaartje dat: tijd om te kijken
 * of hij eruit kan of een nieuwe datum krijgt.
 */
export function StilstandRegel({ soort, door, reden, verwachtTerug, faseNaam, uitkomst }: Props) {
  if (!door && !reden && !verwachtTerug && !faseNaam && !uitkomst) return null;
  const verlopen = !!verwachtTerug && isOverdue(verwachtTerug);
  return (
    <nldd-container gap="4">
      {reden && (
        <nldd-text size="xs">
          <p>{kort(reden, 100)}</p>
        </nldd-text>
      )}
      <nldd-container layout="wrap" gap="4" vertical-alignment="center">
        {uitkomst && <nldd-tag text={UITKOMST_LABELS[uitkomst]} color="neutral" size="sm" />}
        {door && <nldd-tag text={stilstandLabel(soort, door)} color={door === 'ons' ? 'lintblauw' : 'oranje'} size="sm" />}
        {verwachtTerug && (
          <nldd-tag
            text={verlopen ? `Terug verwacht ${formatDateShort(verwachtTerug)}, voorbij` : `Terug verwacht ${formatDateShort(verwachtTerug)}`}
            color={verlopen ? 'warning' : 'neutral'}
            size="sm"
          />
        )}
        {faseNaam && <nldd-tag text={`Fase: ${faseNaam}`} color="neutral" size="sm" />}
      </nldd-container>
    </nldd-container>
  );
}
