import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { RowActionItem, type RowAction } from '@/components/nldd/RowActions';
import { useIsPhone } from '@/hooks/useMediaQuery';

interface Props {
  /** What moves, as it reads before the action: "Fase 2" gives "Fase 2 omhoog". */
  name: string;
  first: boolean;
  last: boolean;
  onUp: () => void;
  onDown: () => void;
  /** Leave out for something that cannot be removed. */
  onRemove?: () => void;
  removeDisabled?: boolean;
}

/**
 * Up, down and remove at the end of an editable line. Three buttons where
 * there is room; on a phone one with a menu, so the field keeps the width.
 */
export function OrderActions({ name, first, last, onUp, onDown, onRemove, removeDisabled }: Props) {
  const phone = useIsPhone();
  const actions: RowAction[] = [
    { text: 'Omhoog', icon: 'arrow-up', onSelect: onUp, disabled: first },
    { text: 'Omlaag', icon: 'arrow-down', onSelect: onDown, disabled: last },
    ...(onRemove
      ? [{ text: 'Verwijderen', icon: 'trash', onSelect: onRemove, disabled: removeDisabled, destructive: true }]
      : []),
  ];

  if (phone) {
    return (
      <nldd-icon-button icon="ellipsis" appearance="neutral-transparent" accessible-label={`Acties voor ${name}`}>
        <nldd-menu slot="popup" placement="bottom-end" accessible-label={`Acties voor ${name}`}>
          {actions.map((action) => (
            <RowActionItem key={action.text} {...action} />
          ))}
        </nldd-menu>
      </nldd-icon-button>
    );
  }
  return (
    <>
      {actions.map((action) => (
        <NlddIconButton
          key={action.text}
          icon={action.icon!}
          accessibleLabel={`${name} ${action.text.toLowerCase()}`}
          size="sm"
          disabled={action.disabled}
          onClick={action.onSelect}
        />
      ))}
    </>
  );
}
