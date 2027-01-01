import { useAuth } from '@/contexts/AuthContext';
import { Modal } from '@/components/common/Modal';
import { ProfileStep } from '@/components/onboarding/ProfileStep';

/** Asking for a team outside the wizard, from the banner in AppLayout. */
export function OnboardingModal({ onClose }: { onClose: () => void }) {
  const { person, refreshAuthStatus } = useAuth();

  return (
    <Modal open onClose={onClose} title="Team aanvragen" dismissText="Annuleer" form>
      <ProfileStep
        teamOnly={!!person?.functie}
        onComplete={async () => {
          await refreshAuthStatus();
          onClose();
        }}
      />
    </Modal>
  );
}
