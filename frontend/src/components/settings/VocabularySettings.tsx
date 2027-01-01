import { InstellingenBlok } from '@/components/common/InstellingenBlok';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { VocabularySwitch } from '@/components/common/VocabularySwitch';
import { VOCABULARY_LABELS } from '@/vocabulary';

export function VocabularySettings() {
  const { vocabularyId, setVocabularyId } = useVocabulary();

  return (
    <InstellingenBlok icon="book" titel="Woordenlijst" samenvatting={VOCABULARY_LABELS[vocabularyId]} uitleg="Kies of je woorden uit het beleid wilt zien, zoals doel en maatregel, of die uit de architectuur, zoals goal en course of action.">

        <VocabularySwitch value={vocabularyId} onChange={setVocabularyId} />
    </InstellingenBlok>
  );
}
