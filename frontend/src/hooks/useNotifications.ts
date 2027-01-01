import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  EARLIER_PER_PAGE,
  getEarlierNotifications,
  markNotificationsUnread,
  getNotifications,
  getNotification,
  getUnreadCount,
  getReplies,
  markNotificationRead,
  markAllNotificationsRead,
  sendMessage,
  replyToNotification,
  reactToMessage,
  getDashboardStats,
} from '@/api/notifications';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { queryKeys } from '@/hooks/queryKeys';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useAuth } from '@/contexts/AuthContext';

/** Returns the person ID only in dev mode (no OIDC), for the backend fallback param. */
function useDevPersonId(): string | undefined {
  const { oidcConfigured } = useAuth();
  const { currentPersonId } = useCurrentPerson();
  return oidcConfigured ? undefined : (currentPersonId ?? undefined);
}

export function useNotifications(unreadOnly = false) {
  const devPersonId = useDevPersonId();
  const { currentPersonId } = useCurrentPerson();
  return useQuery({
    queryKey: queryKeys.notifications.list(unreadOnly),
    queryFn: () => getNotifications(unreadOnly, devPersonId),
    enabled: !!currentPersonId,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });
}

/** What was read or cleared, a page at a time. */
export function useEarlierNotifications(enabled: boolean) {
  const devPersonId = useDevPersonId();
  return useInfiniteQuery({
    queryKey: queryKeys.notifications.earlier(),
    queryFn: ({ pageParam }) => getEarlierNotifications(pageParam, devPersonId),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.length < EARLIER_PER_PAGE ? undefined : pages.length * EARLIER_PER_PAGE),
    enabled,
  });
}

export function useNotification(id: string | undefined) {
  const devPersonId = useDevPersonId();
  return useQuery({
    queryKey: queryKeys.notifications.detail(id),
    queryFn: () => getNotification(id!, devPersonId),
    enabled: !!id,
  });
}

export function useUnreadCount() {
  const devPersonId = useDevPersonId();
  const { currentPersonId } = useCurrentPerson();
  return useQuery({
    queryKey: queryKeys.notifications.count(),
    queryFn: () => getUnreadCount(devPersonId),
    enabled: !!currentPersonId,
    refetchInterval: 30_000,
  });
}

export function useReplies(notificationId: string | undefined) {
  const devPersonId = useDevPersonId();
  return useQuery({
    queryKey: queryKeys.notifications.replies(notificationId),
    queryFn: () => getReplies(notificationId!, devPersonId),
    enabled: !!notificationId,
    refetchInterval: 5_000,
  });
}

export function useMarkNotificationRead() {
  return useMutationWithError({
    mutationFn: (id: string) => markNotificationRead(id),
    optimistic: (id) => ({ id, fields: { is_read: true }, within: [queryKeys.notifications.all] }),
    errorMessage: 'Markeren als gelezen is niet gelukt',
    invalidateKeys: [queryKeys.notifications.all],
  });
}

export function useMarkAllNotificationsRead() {
  const devPersonId = useDevPersonId();
  return useMutationWithError({
    mutationFn: () => markAllNotificationsRead(devPersonId),
    errorMessage: 'Meldingen markeren als gelezen is niet gelukt',
    invalidateKeys: [queryKeys.notifications.all],
  });
}

/** Put notifications back among the new ones. */
export function useMarkNotificationsUnread() {
  const devPersonId = useDevPersonId();
  return useMutationWithError({
    mutationFn: (ids: string[]) => markNotificationsUnread(ids, devPersonId),
    errorMessage: 'Meldingen terugzetten is niet gelukt',
    invalidateKeys: [queryKeys.notifications.all],
  });
}

export function useSendMessage() {
  return useMutationWithError({
    mutationFn: sendMessage,
    errorMessage: 'Bericht versturen is niet gelukt',
    invalidateKeys: [queryKeys.notifications.all],
  });
}

export function useDashboardStats() {
  const devPersonId = useDevPersonId();
  const { currentPersonId } = useCurrentPerson();
  return useQuery({
    queryKey: queryKeys.dashboardStats(currentPersonId ?? undefined),
    queryFn: () => getDashboardStats(devPersonId),
    enabled: !!currentPersonId,
    refetchInterval: 60_000,
  });
}

export function useReactToMessage() {
  return useMutationWithError({
    mutationFn: ({ notificationId, data }: { notificationId: string; data: { sender_id: string; emoji: string } }) =>
      reactToMessage(notificationId, data),
    errorMessage: 'Reactie plaatsen is niet gelukt',
    invalidateKeys: [queryKeys.notifications.all],
  });
}

export function useReplyToNotification() {
  return useMutationWithError({
    mutationFn: ({ notificationId, data }: { notificationId: string; data: { sender_id: string; message: string } }) =>
      replyToNotification(notificationId, data),
    errorMessage: 'Reactie versturen is niet gelukt',
    invalidateKeys: [queryKeys.notifications.all],
  });
}
