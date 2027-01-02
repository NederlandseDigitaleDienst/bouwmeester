import { LeesKolom } from '@/components/common/LeesKolom';
import { AppSettings } from '@/components/settings/AppSettings';
import { ApiKeySettings } from '@/components/settings/ApiKeySettings';
import { MeldingenSettings } from '@/components/settings/MeldingenSettings';
import { MattermostLinkSection } from '@/components/settings/MattermostLinkSection';
import { VocabularySettings } from '@/components/settings/VocabularySettings';
import { WeekberichtSettings } from '@/components/settings/WeekberichtSettings';
import { WebAuthnSettings } from '@/components/settings/WebAuthnSettings';
import { NaamEnFotoSection } from '@/components/smoelenboek/NaamEnFotoSection';

export function InstellingenPage() {
  return (
    <LeesKolom gap="12">
      {/* Wie je bent, wat je wilt horen, hoe het eruitziet, en hoe je inlogt. */}
      <NaamEnFotoSection />
      <MeldingenSettings />
      <WeekberichtSettings />
      <MattermostLinkSection />
      <VocabularySettings />
      <AppSettings />
      <WebAuthnSettings />
      <ApiKeySettings />
    </LeesKolom>
  );
}
