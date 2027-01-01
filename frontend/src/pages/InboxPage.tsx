import { useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { InboxBudget } from '@/components/inbox/InboxOverview';
import { InboxTodo } from '@/components/inbox/InboxTodo';
import { InboxMeldingen } from '@/components/inbox/InboxMeldingen';
import { useNlddEvent } from '@/components/nldd/events';
import { useDashboardStats } from '@/hooks/useNotifications';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useAuth } from '@/contexts/AuthContext';
import { useDismissOnboardingFeature } from '@/hooks/useOnboarding';
import { useManagedEenheden } from '@/hooks/useOrganisatie';
import { useEenheidOverview } from '@/hooks/useTasks';
import { NlddButton } from '@/components/nldd/NlddButton';

const PERSON_LEVEL_TYPES = new Set(['afdeling', 'dienst', 'bureau', 'cluster', 'team']);

function GettingStartedCard() {
  const navigate = useNavigate();
  const { person, refreshAuthStatus } = useAuth();
  const dismissMutation = useDismissOnboardingFeature();
  const bannerRef = useRef<HTMLElement>(null);

  const showIntro = person?.onboarding_features?.some(
    (f) => f.key === 'intro_handleiding',
  );

  const handleDismiss = useCallback(async () => {
    await dismissMutation.mutateAsync({ featureKey: 'intro_handleiding', permanent: true });
    await refreshAuthStatus();
  }, [dismissMutation, refreshAuthStatus]);
  useNlddEvent(bannerRef, 'dismiss', handleDismiss);

  if (!showIntro) return null;

  return (
    <nldd-banner
      ref={bannerRef}
      variant="accent"
      icon="book"
      text="Nieuw hier?"
      supporting-text="Lees in een paar minuten wat je met Bouwmeester kunt doen en waar je begint."
      dismissible
    >
      <NlddButton slot="actions" variant="primary" size="sm" onClick={() => navigate('/docs?tab=introductie')} text="Ontdek Bouwmeester" />
    </nldd-banner>
  );
}

export function InboxPage() {
  const { currentPersonId } = useCurrentPerson();
  const { data: stats } = useDashboardStats();
  const { data: managedEenheden } = useManagedEenheden(currentPersonId ?? undefined);
  const managedEenheid = managedEenheden?.[0] ?? null;
  const managedEenheidId = managedEenheid?.id ?? null;
  const { data: overview } = useEenheidOverview(managedEenheidId);

  const withoutUnit = overview?.unassigned_no_unit_count ?? 0;
  const withoutPerson =
    overview && PERSON_LEVEL_TYPES.has(overview.eenheid_type) ? (overview.unassigned_no_person_count ?? 0) : 0;

  return (
    <nldd-container horizontal-alignment="center">
      <nldd-container max-width="960px" gap="24">
        {/* Getting started card for new users */}
        <GettingStartedCard />

        <InboxTodo personId={currentPersonId} withoutUnit={withoutUnit} withoutPerson={withoutPerson} />
        <InboxBudget stats={stats} personId={currentPersonId} />

        <InboxMeldingen />
      </nldd-container>
    </nldd-container>
  );
}
