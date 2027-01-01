import { useMemo } from 'react';
import { usePermissions } from '@/hooks/usePermissions';
import { useMijnKringen } from '@/hooks/useSmoelenboek';

export type OrganisatieWeergave = '/organisatie' | '/people' | '/samenwerkingsverbanden' | '/smoelenboek' | '/orgplaat';

/** The view a path belongs to. */
export function weergaveVan(pathname: string): OrganisatieWeergave {
  const base = `/${pathname.split('/')[1]}`;
  return base === '/people' || base === '/samenwerkingsverbanden' || base === '/smoelenboek' || base === '/orgplaat' ? base : '/organisatie';
}

/** The ways this person may look at the organisation. */
export function useOrganisatieWeergaven() {
  const { hasPermission, isLoading: rechtenLaden } = usePermissions();
  // The smoelenboek exists only for people in a circle.
  const { data: kringen, isLoading: kringenLaden } = useMijnKringen();
  const eenheden = hasPermission('org:read');
  const personen = hasPermission('people:read');
  const samenwerking = hasPermission('samenwerkingsverband:read');
  const smoelenboek = (kringen?.length ?? 0) > 0;
  const orgplaat = hasPermission('orgplaat:read');
  const weergaven = useMemo(() => {
    const alle: { value: OrganisatieWeergave; label: string; mag: boolean }[] = [
      { value: '/organisatie', label: 'Eenheden', mag: eenheden },
      { value: '/people', label: 'Personen', mag: personen },
      { value: '/samenwerkingsverbanden', label: 'Samenwerking', mag: samenwerking },
      { value: '/smoelenboek', label: 'Smoelenboek', mag: smoelenboek },
      { value: '/orgplaat', label: 'Orgplaat', mag: orgplaat },
    ];
    return alle.filter((w) => w.mag).map(({ value, label }) => ({ value, label }));
  }, [eenheden, personen, samenwerking, smoelenboek, orgplaat]);
  return { weergaven, isLoading: rechtenLaden || kringenLaden };
}
