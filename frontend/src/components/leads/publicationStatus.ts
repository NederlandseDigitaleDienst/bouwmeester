import type { LeadColumn } from '@/types';

interface PublicationStatus {
  /** Will this lead actually appear on the public page right now? */
  visible: boolean;
  /** Human-readable reason when not visible. Null when visible. */
  reason: string | null;
}

/** Staat deze lead op de publieke pagina, en zo niet, waarom niet? */
export function publicationStatus(args: {
  publicVisible: boolean;
  publicTitle: string | null;
  /** The column the lead is in, of its own initiatief. */
  column: LeadColumn | undefined;
}): PublicationStatus {
  if (!args.publicVisible) {
    return { visible: false, reason: 'Toggle "Publiek tonen" staat uit.' };
  }
  if (!args.publicTitle?.trim()) {
    return { visible: false, reason: 'Publieke titel is leeg.' };
  }
  // De backend toont een lead alleen als zijn kolom publiek is.
  if (!args.column?.is_public_visible) {
    return {
      visible: false,
      reason: `De kolom "${args.column?.name ?? 'onbekend'}" staat niet op de publieke pagina.`,
    };
  }
  return { visible: true, reason: null };
}
