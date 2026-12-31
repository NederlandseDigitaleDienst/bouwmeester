import { useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { describeApiKey, type ApiKey } from '@/hooks/useApiKeys';

/** Keys with a button to revoke each. `title` says what stands on top of a row. */
export function ApiKeyList<K extends ApiKey>({
  keys,
  title,
  onRevoke,
  revoking,
}: {
  keys: K[];
  title: (key: K) => string;
  onRevoke: (id: string) => Promise<unknown>;
  revoking: boolean;
}) {
  const [asked, setAsked] = useState<K | null>(null);

  return (
    <>
      <nldd-list type="form" appearance="box-tinted" dividers="always" accessible-label="API-sleutels">
        {keys.map((key) => (
          <nldd-list-item key={key.id}>
            <nldd-icon-cell icon="key" size="20" />
            <nldd-spacer-cell size="8" />
            <nldd-text-cell text={title(key)} supporting-text={describeApiKey(key)} />
            <nldd-cell width="fit-content">
              <NlddIconButton
                icon="trash"
                accessibleLabel={`${title(key)} intrekken`}
                variant="neutral-transparent"
                onClick={() => setAsked(key)}
              />
            </nldd-cell>
          </nldd-list-item>
        ))}
      </nldd-list>
      <ConfirmDialog
        open={!!asked}
        onClose={() => setAsked(null)}
        onConfirm={() => {
          // A failure is a toast; the key then stays in the list.
          if (asked) void onRevoke(asked.id).catch(() => {}).finally(() => setAsked(null));
        }}
        title="API-sleutel intrekken?"
        confirmLabel="Trek sleutel in"
        cancelLabel="Behoud sleutel"
        variant="danger"
        loading={revoking}
      >
        {`Het programma dat ${asked?.naam ?? 'deze sleutel'} gebruikt, kan daarna meteen niets meer lezen.`}
      </ConfirmDialog>
    </>
  );
}
