import { apiGet, apiPost, apiPut } from './client';
import type { Notification, UnreadCountResponse, DashboardStats } from '@/types';

interface MarkedRead {
  marked_read: number;
  /** What to give to `markNotificationsUnread` to undo it. */
  ids: string[];
}

export async function getNotifications(
  unreadOnly = false,
  devPersonId?: string,
): Promise<Notification[]> {
  const params: Record<string, string> = {};
  if (unreadOnly) params.unread_only = 'true';
  if (devPersonId) params.person_id = devPersonId;
  return apiGet<Notification[]>('/api/notifications', params);
}

export const EARLIER_PER_PAGE = 30;

/** What was read or cleared, latest first. */
export async function getEarlierNotifications(skip: number, devPersonId?: string): Promise<Notification[]> {
  const params: Record<string, string> = { read_only: 'true', skip: String(skip), limit: String(EARLIER_PER_PAGE) };
  if (devPersonId) params.person_id = devPersonId;
  return apiGet<Notification[]>('/api/notifications', params);
}

export async function getNotification(id: string, devPersonId?: string): Promise<Notification> {
  const params: Record<string, string> = {};
  if (devPersonId) params.person_id = devPersonId;
  return apiGet<Notification>(`/api/notifications/${id}`, params);
}

export async function getUnreadCount(devPersonId?: string): Promise<UnreadCountResponse> {
  const params: Record<string, string> = {};
  if (devPersonId) params.person_id = devPersonId;
  return apiGet<UnreadCountResponse>('/api/notifications/count', params);
}

export async function getReplies(notificationId: string, devPersonId?: string): Promise<Notification[]> {
  const params: Record<string, string> = {};
  if (devPersonId) params.person_id = devPersonId;
  return apiGet<Notification[]>(`/api/notifications/${notificationId}/replies`, params);
}

export async function markNotificationRead(id: string): Promise<Notification> {
  return apiPut<Notification>(`/api/notifications/${id}/read`);
}

export async function markAllNotificationsRead(devPersonId?: string): Promise<MarkedRead> {
  const params = devPersonId ? `?person_id=${encodeURIComponent(devPersonId)}` : '';
  return apiPut<MarkedRead>(`/api/notifications/read-all${params}`);
}

/** Put them back among the new ones. */
export async function markNotificationsUnread(ids: string[], devPersonId?: string): Promise<UnreadCountResponse> {
  const params = devPersonId ? `?person_id=${encodeURIComponent(devPersonId)}` : '';
  return apiPut<UnreadCountResponse>(`/api/notifications/unread${params}`, { ids });
}

export async function sendMessage(data: {
  person_id: string;
  sender_id: string;
  message: string;
}): Promise<Notification> {
  return apiPost<Notification>('/api/notifications/send', data);
}

export async function replyToNotification(
  notificationId: string,
  data: { sender_id: string; message: string },
): Promise<Notification> {
  return apiPost<Notification>(`/api/notifications/${notificationId}/reply`, data);
}

export async function reactToMessage(
  notificationId: string,
  data: { sender_id: string; emoji: string },
): Promise<{ action: string }> {
  return apiPost<{ action: string }>(`/api/notifications/${notificationId}/react`, data);
}

export async function getDashboardStats(devPersonId?: string): Promise<DashboardStats> {
  const params: Record<string, string> = {};
  if (devPersonId) params.person_id = devPersonId;
  return apiGet<DashboardStats>('/api/notifications/dashboard-stats', params);
}
