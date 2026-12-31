import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePermissions } from '@/hooks/usePermissions';
import { usePersonOrganisaties } from '@/hooks/usePeople';

interface Grant {
  rol: string;
  person_id?: string | null;
  eenheid_id?: string | null;
}

/**
 * Whether to offer giving, changing and removing roles on a resource, like
 * `_require_grant_authority` on the backend: whoever manages resource roles,
 * or an eigenaar of this resource (also through an eenheid). The backend also
 * weighs the owning eenheid, so it can still refuse.
 */
export function useCanGrant(grants: Grant[]): boolean {
  const { hasPermission } = usePermissions();
  const { currentPerson } = useCurrentPerson();
  const manages = hasPermission('resource_permission:manage');
  const owners = grants.filter((g) => g.rol === 'eigenaar');
  const asksEenheid = !manages && owners.some((g) => g.eenheid_id);
  const { data: plaatsingen } = usePersonOrganisaties(
    asksEenheid ? (currentPerson?.id ?? null) : null,
  );
  if (manages) return true;
  if (!currentPerson) return false;
  const eenheden = new Set((plaatsingen ?? []).map((p) => p.organisatie_eenheid_id));
  return owners.some(
    (g) => g.person_id === currentPerson.id || (!!g.eenheid_id && eenheden.has(g.eenheid_id)),
  );
}
