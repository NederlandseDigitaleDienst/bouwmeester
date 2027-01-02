import { InstellingenBlok } from '@/components/common/InstellingenBlok';
import { AppStep } from '@/components/onboarding/AppStep';
import { APP_GEBRUIK_UITLEG } from '@/components/onboarding/appGebruik';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateLong } from '@/utils/dates';
import { isAppOnPhone } from '@/utils/installApp';

/** What we know about the app on your phone, and how to get it. */
export function AppSettings() {
  const { person } = useAuth();
  const day = person?.app_geopend_op;
  const known = !!day || isAppOnPhone();

  return (
    <InstellingenBlok
      icon="mobile"
      titel="App op je telefoon"
      samenvatting={day ? `laatst geopend op ${formatDateLong(day)}` : known ? 'in gebruik' : 'nog niet gebruikt'}
      uitleg={known ? APP_GEBRUIK_UITLEG : undefined}
    >
      {known ? null : <AppStep />}
    </InstellingenBlok>
  );
}
