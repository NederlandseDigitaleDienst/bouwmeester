import { NlddActionText } from '@/components/nldd/NlddLink';
import { usePersonDetail } from '@/contexts/PersonDetailContext';

interface PersonNameProps {
  /** Without an id this is only text: someone who is not in Bouwmeester. */
  id?: string | null;
  naam: string;
  size?: 'xs' | 'sm' | 'md';
}

/** A name in a text or a field, which opens the card of that person. */
export function PersonName({ id, naam, size }: PersonNameProps) {
  const { openPersonDetail } = usePersonDetail();
  if (!id) return size ? <nldd-text size={size}><span>{naam}</span></nldd-text> : <>{naam}</>;
  return <NlddActionText text={naam} size={size} onClick={() => openPersonDetail(id)} />;
}
