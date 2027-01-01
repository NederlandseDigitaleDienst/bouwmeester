import { useVocabulary } from '@/contexts/VocabularyContext';
import { VocabularySwitch } from '@/components/common/VocabularySwitch';

export function VocabularySettings() {
  const { vocabularyId, setVocabularyId } = useVocabulary();

  return (
    <nldd-card>
      <nldd-container padding="24" sm-padding="16" gap="16">
        <nldd-container gap="2">
          <nldd-title size="display-5"><h2>Woordenlijst</h2></nldd-title>
          <nldd-text size="sm" color="secondary">
            <p>Kies of je woorden uit het beleid wilt zien, zoals doel en maatregel, of die uit de architectuur, zoals goal en course of action.</p>
          </nldd-text>
        </nldd-container>

        <VocabularySwitch value={vocabularyId} onChange={setVocabularyId} />
      </nldd-container>
    </nldd-card>
  );
}
