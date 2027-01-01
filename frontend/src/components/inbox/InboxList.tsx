import { useState, type ReactNode } from 'react';
import { Modal } from '@/components/common/Modal';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { useLastValue } from '@/hooks/useLastValue';
import { formatDateTimeShort } from '@/utils/dates';
import { InboxItemCard, type InboxItemAction } from './InboxItem';
import type { InboxItem } from '@/types';

interface InboxListProps {
  items: InboxItem[];
  /** What is in it, for a screen reader. */
  label: string;
  onOpenThread?: (id: string) => void;
  onMarkRead?: (id: string) => void;
  /** What can be done with a row without opening it. */
  action?: InboxItemAction;
  /** A last row, after the notifications. */
  children?: ReactNode;
}

/**
 * One list, newest first, as the API returns it, with the kind of notification
 * as the icon of its row. `box-base` because the page behind it is tinted: the
 * rows sit on one card with dividers, instead of a card for each.
 */
export function InboxList({ items, label, onOpenThread, onMarkRead, action, children }: InboxListProps) {
  // Here and not in the row: opening a notification can take its row away.
  const [text, setText] = useState<InboxItem | null>(null);
  const shown = useLastValue(text);

  return (
    <>
      <nldd-list appearance="box-base" accessible-label={label}>
        {items.map((item) => (
          <InboxItemCard key={item.id} item={item} onOpenThread={onOpenThread} onMarkRead={onMarkRead} onShowText={setText} action={action} />
        ))}
        {children}
      </nldd-list>
      <Modal open={!!text} onClose={() => setText(null)} title={shown?.title ?? ''} entityLabel={shown && formatDateTimeShort(shown.created_at)}>
        <RichTextDisplay content={shown?.description ?? null} fallback="Hier hoort geen tekst bij." />
      </Modal>
    </>
  );
}
