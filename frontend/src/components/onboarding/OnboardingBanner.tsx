import { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useDismissOnboardingFeature } from '@/hooks/useOnboarding';
import { openSteps } from '@/hooks/useAppGeopend';
import { NlddButton } from '@/components/nldd/NlddButton';
import { OnboardingWizard } from './OnboardingWizard';

const TEXTS: Record<string, string> = {
  profile: 'Je profiel is nog niet compleet.',
  klopt_dit: 'Kijk even of je functie en leidinggevende nog kloppen.',
  naam_en_foto: 'Kijk even naar je naam en foto voor het smoelenboek.',
  mattermost: 'Koppel Mattermost om in de kanalen van je team te komen.',
  app: 'Zet Bouwmeester als app op je telefoon.',
};

/**
 * A step that came up while someone was working, like the photo after their
 * team was approved. It waits here, because the wizard at login replaces the
 * whole app and with it whatever they were typing.
 */
export function OnboardingBanner() {
  const { person, oidcConfigured, refreshAuthStatus } = useAuth();
  const dismiss = useDismissOnboardingFeature();
  const [open, setOpen] = useState(false);

  const features = oidcConfigured ? openSteps(person?.onboarding_features ?? []) : [];
  if (features.length === 0) {
    if (open) setOpen(false);
    return null;
  }
  const first = features[0];
  const text = TEXTS[first.key];
  if (open) return <OnboardingWizard features={features} />;
  if (!text) return null;

  return (
    <nldd-banner variant="accent" size="sm" text={text}>
      <nldd-container slot="actions" layout="row" gap="8">
        <NlddButton text="Bekijken" variant="neutral-tinted" size="sm" onClick={() => setOpen(true)} />
        {first.dismissible && (
          <NlddButton
            text="Later"
            variant="neutral-transparent"
            size="sm"
            loading={dismiss.isPending}
            onClick={() =>
              dismiss.mutate({ featureKey: first.key, permanent: false }, { onSuccess: () => refreshAuthStatus() })
            }
          />
        )}
      </nldd-container>
    </nldd-banner>
  );
}
