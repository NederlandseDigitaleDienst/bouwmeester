import { ApiKeySettings } from '@/components/settings/ApiKeySettings';
import { MeldingenSettings } from '@/components/settings/MeldingenSettings';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { MattermostLinkSection } from '@/components/settings/MattermostLinkSection';
import { VocabularySettings } from '@/components/settings/VocabularySettings';
import { WeekberichtSettings } from '@/components/settings/WeekberichtSettings';
import { WebAuthnSettings } from '@/components/settings/WebAuthnSettings';
import { NaamEnFotoSection } from '@/components/smoelenboek/NaamEnFotoSection';

export function InstellingenPage() {
  const phone = useIsPhone();
  return (
    <nldd-container max-width="640px" horizontal-alignment="center" gap="24">
      <VocabularySettings />
      {phone && <MeldingenSettings />}
      <NaamEnFotoSection />
      <WebAuthnSettings />
      <MattermostLinkSection />
      <WeekberichtSettings />
      <ApiKeySettings />
    </nldd-container>
  );
}
