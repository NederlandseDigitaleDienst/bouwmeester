import { OpdrachtForm } from '@/components/opdrachten/OpdrachtForm';
import { useOpdrachtCreate } from '@/contexts/OpdrachtCreateContext';

export function OpdrachtCreateModal() {
  const { isOpen, defaults, closeOpdrachtCreate } = useOpdrachtCreate();
  return isOpen ? <OpdrachtForm onClose={closeOpdrachtCreate} defaults={defaults ?? undefined} /> : null;
}
