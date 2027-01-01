import { useMemo } from 'react';
import { useMijnOrganisaties } from '@/hooks/useOrganisatie';
import { usePermissions } from '@/hooks/usePermissions';
import { useMijnKringen } from '@/hooks/useSmoelenboek';
import { useUIStore } from '@/store/ui';

/**
 * Where the eenheden and the people start: the smoelenboek someone is in and
 * every organisation they work in or are employed by. One rule for both, so
 * they never show a different part of the government.
 */
export function useEigenOrganisaties() {
  const { hasPermission } = usePermissions();
  const { heleOverheid } = useUIStore();
  const { data: kringen, isLoading: kringenLaden } = useMijnKringen();
  const { data: mijn, isLoading: organisatiesLaden } = useMijnOrganisaties();
  const magLezen = hasPermission('org:read');

  return useMemo(() => {
    const kringIds = new Set((kringen ?? []).flatMap((k) => k.eenheid_ids));
    const organisaties = magLezen ? (mijn ?? []) : [];
    const heeftEigen = (kringen ?? []).length > 0 || organisaties.some((o) => o.geheel);
    return {
      kringIds,
      heeftKring: (kringen ?? []).length > 0,
      /** Those shown with everyone in them, so without a ministry that only employs me. */
      organisaties: organisaties.filter((o) => o.geheel),
      eenheidIds: new Set([...kringIds, ...organisaties.flatMap((o) => o.eenheid_ids)]),
      heeftEigen,
      /** Only the own ones are shown now. */
      alleenEigen: heeftEigen && !heleOverheid,
      laden: kringenLaden || organisatiesLaden,
    };
  }, [kringen, mijn, magLezen, heleOverheid, kringenLaden, organisatiesLaden]);
}
