import { format, formatDistanceToNowStrict, isToday } from 'date-fns';
import { nl } from 'date-fns/locale';

/** The year, only where it is not this one: "5 jan" in a list says nothing about which January. */
function jaarErbij(date: Date): string {
  return date.getFullYear() === new Date().getFullYear() ? '' : ' yyyy';
}

/** "15 jan", or "15 jan 2025" in another year: compact date for cards/lists */
export function formatDateShort(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  return format(date, `d MMM${jaarErbij(date)}`, { locale: nl });
}

/** "15 januari 2025" — full date for detail views */
export function formatDateLong(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  return format(new Date(dateStr), 'd MMMM yyyy', { locale: nl });
}

/** "15 jan, 10:30", or "15 jan 2025, 10:30" in another year: date + time for inbox items */
export function formatDateTimeShort(dateStr: string): string {
  const date = new Date(dateStr);
  return format(date, `d MMM${jaarErbij(date)}, HH:mm`, { locale: nl });
}

/** "10:30" */
export function formatTime(dateStr: string): string {
  return format(new Date(dateStr), 'HH:mm');
}

/** "10:30" today, otherwise "15 jan" or "15 jan 2025": when something came in */
export function formatReceived(dateStr: string): string {
  const date = new Date(dateStr);
  return isToday(date) ? formatTime(dateStr) : formatDateShort(dateStr);
}

/** "15 januari 2025, 10:30": a moment that stays relevant for longer than a year */
export function formatDateTimeLong(dateStr: string): string {
  return format(new Date(dateStr), 'd MMMM yyyy, HH:mm', { locale: nl });
}

/** "Zojuist" / "5 minuten geleden" / "3 uur geleden" — relative time */
export function timeAgo(dateStr: string): string {
  const date = new Date(dateStr);
  const diffMs = Date.now() - date.getTime();
  if (diffMs < 60_000) return 'Zojuist';
  return formatDistanceToNowStrict(date, { addSuffix: true, locale: nl });
}

/** Check if a due_date string is before today */
export function isOverdue(dueDateStr: string): boolean {
  const dueDate = new Date(dueDateStr);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return dueDate < today;
}

/** Today as "YYYY-MM-DD" for form defaults */
export function todayISO(): string {
  return format(new Date(), 'yyyy-MM-dd');
}

/** The message under an end date that is before the start; ISO dates compare as text. */
export function periodeFoutmelding(start?: string | null, eind?: string | null): string | undefined {
  return start && eind && eind < start ? 'De einddatum ligt voor de startdatum.' : undefined;
}

/** "Sinds 1 jan 2027", "Vanaf 1 feb 2027" or "1 jan 2027 t/m 30 jun 2027". */
export function periodeTekst(start: string, eind?: string | null): string {
  if (eind) return `${formatDateShort(start)} t/m ${formatDateShort(eind)}`;
  return `${start.slice(0, 10) > todayISO() ? 'Vanaf' : 'Sinds'} ${formatDateShort(start)}`;
}

/** "2027-01-31" of a moment in the Netherlands, wherever the browser is. */
export const dagInNederland = (moment: Date): string => nederlandseDag.format(moment);
const nederlandseDag = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam', dateStyle: 'short' });
