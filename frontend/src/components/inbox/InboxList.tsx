import { useState } from 'react';
import { Modal } from '@/components/common/Modal';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { useLastValue } from '@/hooks/useLastValue';
import { formatDateTimeShort } from '@/utils/dates';
import { InboxItemCard } from './InboxItem';
import { EmptyState } from '@/components/common/EmptyState';
import type { InboxItem } from '@/types';

interface InboxListProps {
  items: InboxItem[];
  onOpenThread?: (id: string) => void;
  onMarkRead?: (id: string) => void;
}

/**
 * One list, newest first, as the API returns it.
 *
 * It used to group by type, with a label per group. Almost everything is a
 * `notification`, so in practice that printed one label, "Meldingen (49)",
 * right under the "Meldingen" heading, and when there were several groups it
 * broke the one order an inbox should have: when did this come in. Each row
 * now carries its type as an icon instead.
 *
 * `box-base` because the page behind it is tinted: the rows sit on one card
 * with dividers, instead of 49 separate cards each with its own border and
 * shadow competing for attention.
 */
export function InboxList({ items, onOpenThread, onMarkRead }: InboxListProps) {
  const [text, setText] = useState<InboxItem | null>(null);
  const shown = useLastValue(text);

  if (items.length === 0) {
    return (
      <EmptyState
        icon="inbox"
        title="Je bent bij"
        description="Nieuwe berichten en meldingen komen hier te staan."
      />
    );
  }

  return (
    <>
      <nldd-list appearance="box-base" accessible-label="Meldingen">
        {items.map((item) => (
          <InboxItemCard key={item.id} item={item} onOpenThread={onOpenThread} onMarkRead={onMarkRead} onShowText={setText} />
        ))}
      </nldd-list>
      <Modal open={!!text} onClose={() => setText(null)} title={shown?.title ?? ''} entityLabel={shown && formatDateTimeShort(shown.created_at)}>
        <RichTextDisplay content={shown?.description ?? null} fallback="Hier hoort geen tekst bij." />
      </Modal>
    </>
  );
}
