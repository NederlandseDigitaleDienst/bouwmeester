/**
 * Returns true if the person was active within the given threshold (default 5 minutes).
 * Accepts any object with a `last_seen_at` field (works with both Person and AdminUser).
 * Returns false for agents — bots shouldn't show "online" status.
 */
export function isPersonOnline(
  person: { last_seen_at?: string | null; is_agent?: boolean },
  thresholdMinutes = 5,
): boolean {
  if (person.is_agent) return false;
  if (!person.last_seen_at) return false;
  const diff = Date.now() - new Date(person.last_seen_at).getTime();
  return diff < thresholdMinutes * 60 * 1000;
}
