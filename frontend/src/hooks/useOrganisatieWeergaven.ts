import { useMemo } from 'react';
import { usePermissions } from '@/hooks/usePermissions';

export type OrganisatieWeergave = '/organisatie' | '/people' | '/samenwerkingsverbanden' | '/orgplaat';

/** The view a path belongs to. */
export function weergaveVan(pathname: string): OrganisatieWeergave {
  const base = `/${pathname.split('/')[1]}`;
  return base === '/people' || base === '/samenwerkingsverbanden' || base === '/orgplaat' ? base : '/organisatie';
}

/** The ways this person may look at the organisation. */
export function useOrganisatieWeergaven() {
  const { hasPermission, isLoading } = usePermissions();
  const eenheden = hasPermission('org:read');
  const mensen = hasPermission('people:read');
  const samenwerking = hasPermission('samenwerkingsverband:read');
  const orgplaat = hasPermission('orgplaat:read');
  const weergaven = useMemo(() => {
    const alle: { value: OrganisatieWeergave; label: string; mag: boolean }[] = [
      { value: '/organisatie', label: 'Eenheden', mag: eenheden },
      { value: '/people', label: 'Mensen', mag: mensen },
      { value: '/samenwerkingsverbanden', label: 'Samenwerking', mag: samenwerking },
      { value: '/orgplaat', label: 'Orgplaat', mag: orgplaat },
    ];
    return alle.filter((w) => w.mag).map(({ value, label }) => ({ value, label }));
  }, [eenheden, mensen, samenwerking, orgplaat]);
  return { weergaven, isLoading };
}
