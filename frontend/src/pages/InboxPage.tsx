import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { InboxBudget, InboxDecisions } from '@/components/inbox/InboxOverview';
import { InboxTodo } from '@/components/inbox/InboxTodo';
import { InboxList } from '@/components/inbox/InboxList';
import { MessageThread } from '@/components/inbox/MessageThread';
import { LoadError } from '@/components/common/LoadError';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { useNlddEvent } from '@/components/nldd/events';
import { useNotifications, useDashboardStats, useMarkAllNotificationsRead, useMarkNotificationRead, useUnreadCount } from '@/hooks/useNotifications';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useAuth } from '@/contexts/AuthContext';
import { useDismissOnboardingFeature } from '@/hooks/useOnboarding';
import { useManagedEenheden } from '@/hooks/useOrganisatie';
import { useEenheidOverview } from '@/hooks/useTasks';
import type { InboxItem } from '@/types';
import { NlddButton } from '@/components/nldd/NlddButton';

const NOTIFICATION_TYPE_MAP: Record<string, string> = {
  task_assigned: 'task',
  task_reassigned: 'task',
  task_completed: 'task',
  task_overdue: 'task',
  edge_created: 'node',
  node_updated: 'node',
  stakeholder_added: 'notification',
  stakeholder_role_changed: 'notification',
  coverage_needed: 'notification',
  politieke_input_imported: 'notification',
  mention: 'notification',
  direct_message: 'message',
  agent_prompt: 'message',
  opdracht_created: 'notification',
  opdracht_status_changed: 'notification',
};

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
      supporting-text="Lees de introductie om te ontdekken wat je met Bouwmeester kunt doen en hoe je snel op weg komt."
      dismissible
    >
      <NlddButton slot="actions" variant="primary" size="sm" onClick={() => navigate('/docs?tab=introductie')} text="Ontdek Bouwmeester" />
    </nldd-banner>
  );
}

export function InboxPage() {
  const navigate = useNavigate();
  const [openThreadId, setOpenThreadId] = useState<string | null>(null);

  const { currentPersonId } = useCurrentPerson();
  const { data: notifications, isLoading: notificationsLoading, isError: notificationsFailed, refetch: refetchNotifications } = useNotifications();
  const { data: unread } = useUnreadCount();
  const { data: stats } = useDashboardStats();
  const markAllRead = useMarkAllNotificationsRead();
  const markRead = useMarkNotificationRead();
  const { data: managedEenheden } = useManagedEenheden(currentPersonId ?? undefined);
  const managedEenheid = managedEenheden?.[0] ?? null;
  const managedEenheidId = managedEenheid?.id ?? null;
  const { data: overview } = useEenheidOverview(managedEenheidId);

  const visibleUnassignedCount = overview
    ? (overview.unassigned_no_unit_count ?? 0) +
      (PERSON_LEVEL_TYPES.has(overview.eenheid_type) ? (overview.unassigned_no_person_count ?? 0) : 0)
    : 0;

  const inboxItems: InboxItem[] = (notifications ?? []).map((n) => ({
    id: n.id,
    type: NOTIFICATION_TYPE_MAP[n.type] ?? 'notification',
    notification_type: n.type,
    title: n.title,
    description: n.last_message ?? n.message,
    node_id: n.related_node_id,
    task_id: n.related_task_id,
    lead_id: n.related_lead_id,
    sender_name: n.sender_name,
    reply_count: n.reply_count,
    // The list is in order of the latest reply, so that is the date to show.
    created_at: n.last_activity_at ?? n.created_at,
    read: n.is_read,
  }));

  // From the server: the list holds the latest fifty.
  const unreadCount = unread?.count ?? inboxItems.filter((item) => !item.read).length;
  const hasUnread = unreadCount > 0;

  return (
    <nldd-container horizontal-alignment="center">
      <nldd-container max-width="960px" gap="24">
        {/* Getting started card for new users */}
        <GettingStartedCard />

        <InboxTodo personId={currentPersonId} />
        <InboxDecisions unassignedCount={visibleUnassignedCount} />
        <InboxBudget stats={stats} personId={currentPersonId} />

        <nldd-container gap="12">
          {/* Unread is the number that asks for something; the total is visible
              by scrolling. */}
          <nldd-title
            size="display-5"
            heading-level={2}
            text="Meldingen"
            {...(hasUnread ? { 'supporting-text': `${unreadCount} ongelezen` } : {})}
          >
            {hasUnread && (
              <NlddButton
                slot="end"
                variant="neutral-tinted"
                size="sm"
                startIcon="check-mark"
                onClick={() => markAllRead.mutate()}
                text="Alles gelezen"
              />
            )}
          </nldd-title>

          {notificationsLoading ? (
            <LoadingSpinner padding="32" />
          ) : notificationsFailed && !notifications ? (
            <LoadError what="De meldingen" onRetry={() => void refetchNotifications()} />
          ) : inboxItems.length > 0 ? (
            <InboxList items={inboxItems} onOpenThread={setOpenThreadId} onMarkRead={(id) => markRead.mutate(id)} />
          ) : (
            <EmptyState
              icon="inbox"
              title="Geen nieuwe meldingen"
              description="Toewijzingen en vermeldingen komen hier binnen."
              /* One suggestion, not two equal ones: a centred dialog lays its
                 actions out stacked and full-width. */
              action={<NlddButton variant="secondary" onClick={() => navigate('/corpus')} text="Bekijk corpus" />}
            />
          )}
        </nldd-container>

        {/* Thread modal */}
        {openThreadId && (
          <MessageThread
            notificationId={openThreadId}
            onClose={() => setOpenThreadId(null)}
          />
        )}
      </nldd-container>
    </nldd-container>
  );
}
