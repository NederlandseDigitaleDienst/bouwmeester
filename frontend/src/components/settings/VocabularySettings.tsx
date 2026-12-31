import { useVocabulary } from '@/contexts/VocabularyContext';
import { VocabularySwitch } from '@/components/common/VocabularySwitch';
import { Icon } from '@/components/nldd/Icon';

export function VocabularySettings() {
  const { vocabularyId, setVocabularyId } = useVocabulary();

  return (
    <nldd-card>
      <nldd-container padding="24" sm-padding="16" gap="16">
        <nldd-container layout="row" gap="12" vertical-alignment="center">
          <Icon name="book" size="lg" />
          <nldd-container grow width="0" gap="2">
            <nldd-title size="display-5"><h2>Vocabulaire</h2></nldd-title>
            <nldd-text size="sm" color="secondary">
              <p>Kies de terminologie die je wilt gebruiken in de applicatie.</p>
            </nldd-text>
          </nldd-container>
        </nldd-container>

        <VocabularySwitch value={vocabularyId} onChange={setVocabularyId} />
      </nldd-container>
    </nldd-card>
  );
}
