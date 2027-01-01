import { NlddActionText } from '@/components/nldd/NlddLink';
import { useUIStore } from '@/store/ui';

/**
 * Who works in a circle starts with the organisations they belong to. This line
 * says so and opens the rest, in sight on every width. One choice for the
 * units and the people.
 */
export function EigenOfAlles({ verder = false }: {
  /** Nothing matched in the own organisations, so what is shown comes from all of government. */
  verder?: boolean;
}) {
  const { heleOverheid, setHeleOverheid } = useUIStore();
  return (
    <nldd-text size="sm">
      <p>
        {heleOverheid
          ? 'Je ziet de hele overheid. '
          : verder
            ? 'Niets gevonden in je eigen organisaties. Dit komt uit de hele overheid. '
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
