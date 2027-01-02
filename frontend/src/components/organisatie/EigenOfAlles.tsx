import { NlddActionText } from '@/components/nldd/NlddLink';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePersonOrganisaties } from '@/hooks/usePeople';
import { useUIStore } from '@/store/ui';
import type { PersonOrganisatie } from '@/types';
import { todayISO } from '@/utils/dates';
import { opsomming } from '@/utils/tekst';
import { eenheidNaam } from '@/utils/eenheid';

/** "Je werkt bij Team A en bent in dienst bij ODI.", as far as that is known. */
export function mijnPlek(plaatsingen: PersonOrganisatie[]): string | null {
  const nu = plaatsingen.filter((p) => p.start_datum <= todayISO());
  if (nu.length === 0) return null;
  const werkgevers = nu.flatMap((p) => p.in_dienst_bij?.kort ?? []);
  return `Je werkt bij ${opsomming(nu.map((p) => eenheidNaam(p.organisatie_eenheid_naam, p.onderdeel_van)))}${werkgevers.length > 0 ? ` en bent in dienst bij ${opsomming(werkgevers)}` : ''}.`;
}

/**
 * The eenheden and the people start with the organisations someone belongs to.
 * This line says why those and opens the rest, in sight on every width. One
 * choice for both.
 */
export function EigenOfAlles({ verder = false }: {
  /** Nothing matched in the own organisations, so what is shown comes from all of government. */
  verder?: boolean;
}) {
  const { heleOverheid, setHeleOverheid } = useUIStore();
  const { currentPersonId } = useCurrentPerson();
  const { data: plaatsingen = [] } = usePersonOrganisaties(currentPersonId);
  const plek = mijnPlek(plaatsingen);
  return (
    <nldd-text size="sm">
      <p>
        {heleOverheid
          ? 'Je ziet de hele overheid. '
          : verder
            ? 'Niets gevonden in je eigen organisaties. Dit komt uit de hele overheid. '
            : plek
              ? `${plek} Daarom zie je deze organisaties. `
              : 'Je ziet de organisaties waar je bij hoort. '}
        {!verder && (
          <NlddActionText
            text={heleOverheid ? 'Toon alleen mijn organisaties' : 'Toon de hele overheid'}
            onClick={() => setHeleOverheid(!heleOverheid)}
          />
        )}
      </p>
    </nldd-text>
  );
}
