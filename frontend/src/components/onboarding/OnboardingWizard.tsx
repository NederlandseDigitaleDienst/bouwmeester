import { Modal } from '@/components/common/Modal';
import { useAuth, type OnboardingFeature } from '@/contexts/AuthContext';
import {
  useDismissOnboardingFeature,
  useRefreshOnboardingFeatures,
} from '@/hooks/useOnboarding';
import { ProfileStep } from '@/components/onboarding/ProfileStep';
import { KloptDitStep } from '@/components/onboarding/KloptDitStep';
import { MattermostStep } from '@/components/onboarding/MattermostStep';
import { AppStep } from '@/components/onboarding/AppStep';
import { NaamEnFotoSection } from '@/components/smoelenboek/NaamEnFotoSection';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

interface StepComponentProps {
  onComplete: () => void;
  /** Closes the step for now, as the button Later does. */
  onLater: () => void;
}

function NaamEnFotoStep({ onComplete }: StepComponentProps) {
  return <NaamEnFotoSection onKlaar={onComplete} />;
}

const STEP_COMPONENTS: Record<string, React.ComponentType<StepComponentProps>> = {
  profile: ProfileStep,
  klopt_dit: KloptDitStep,
  naam_en_foto: NaamEnFotoStep,
  mattermost: MattermostStep,
  app: AppStep,
};

export function OnboardingWizard({ features }: { features: OnboardingFeature[] }) {
  // The most steps seen so far, so "Stap 2 van 3" still holds after the first is done.
  const [totalSteps, setTotalSteps] = useState(features.length);
  if (features.length > totalSteps) setTotalSteps(features.length);
  const stepNumber = totalSteps - features.length + 1;

  const { refreshAuthStatus } = useAuth();
  const dismissMutation = useDismissOnboardingFeature();
  const refreshMutation = useRefreshOnboardingFeatures();
  const dismissAttempted = useRef(false);

  const current = features[0];
  const StepComponent = STEP_COMPONENTS[current.key];

  const handleComplete = useCallback(async () => {
    // A step is "complete" when its underlying data exists; the backend's
    // check_complete drops it from pending on the next /status call. We
    // pop the session cache first so the recomputation actually runs.
    await refreshMutation.mutateAsync();
    await refreshAuthStatus();
  }, [refreshMutation, refreshAuthStatus]);

  const handleDismiss = useCallback(async (permanent: boolean) => {
    await dismissMutation.mutateAsync({
      featureKey: current.key,
      permanent,
    });
    await refreshAuthStatus();
  }, [dismissMutation, current.key, refreshAuthStatus]);

  let footer: ReactNode = null;
  if (current.dismissible) {
    footer = (
      <nldd-container layout="row" vertical-alignment="center" width="full">
        <NlddButton
          text="Later"
          variant="neutral-transparent"
          disabled={dismissMutation.isPending}
          onClick={() => handleDismiss(false)}
        />
        <nldd-spacer size="flexible" direction="horizontal" />
        <NlddButton
          text="Niet meer tonen"
          variant="neutral-transparent"
          size="sm"
          disabled={dismissMutation.isPending}
          onClick={() => handleDismiss(true)}
        />
      </nldd-container>
    );
  }

  // Auto-dismiss unknown features to avoid blocking the user.
  // Guard against infinite loops: only attempt once per unknown feature,
  // and skip while a dismiss is already in flight.
  const unknownFeature = !StepComponent;
  useEffect(() => {
    if (unknownFeature && !dismissMutation.isPending && !dismissAttempted.current) {
      dismissAttempted.current = true;
      handleDismiss(false);
    }
  }, [unknownFeature, dismissMutation.isPending, handleDismiss]);

  // Reset the guard when the feature key changes (moved to a known feature).
  useEffect(() => {
    dismissAttempted.current = false;
  }, [current.key]);

  if (unknownFeature) return null;

  // Someone who has been here for a while is not new: then the step names itself.
  const title = current.key === 'profile' || stepNumber > 1 ? 'Welkom bij Bouwmeester' : current.label;

  return (
    <Modal
      open
      onClose={() => {}}
      title={title}
      entityLabel={totalSteps > 1 ? `Stap ${stepNumber} van ${totalSteps}` : undefined}
      closeable={false}
      footer={footer}
    >
      {/* Reserves the height, so the window does not jump between steps. */}
      <nldd-container min-height="350px">
        <StepComponent onComplete={handleComplete} onLater={() => void handleDismiss(false)} />
      </nldd-container>
    </Modal>
  );
}
