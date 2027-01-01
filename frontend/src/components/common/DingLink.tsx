import { NlddActionText } from '@/components/nldd/NlddLink';
import { usePermissions } from '@/hooks/usePermissions';
import { useOpenDing, type Ding } from '@/hooks/useOpenDing';

interface DingLinkProps {
  ding: Ding | null | undefined;
  naam: string;
  /** `inherit` in a heading or a sentence, which have a size of their own. */
  size?: 'xs' | 'sm' | 'md' | 'inherit';
}

/**
 * The name of a thing in a text or a field, which opens it. Without an id, or
 * for an eenheid without the right to read the organisation, it is only text.
 * A person has `PersonName`.
 */
export function DingLink({ ding, naam, size = 'sm' }: DingLinkProps) {
  const { hasPermission } = usePermissions();
  const { open } = useOpenDing();
  const mag = ding?.id && (ding.soort !== 'eenheid' || hasPermission('org:read'));
  const inherit = size === 'inherit';
  if (!mag) return inherit ? <>{naam}</> : <nldd-text size={size}><span>{naam}</span></nldd-text>;
  return <NlddActionText text={naam} {...(inherit ? {} : { size })} onClick={() => open(ding)} />;
}
