import { Suspense } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { ViewToggle } from '@/components/common/ViewToggle';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useOrganisatieWeergaven, weergaveVan, type OrganisatieWeergave } from '@/hooks/useOrganisatieWeergaven';
import { usePreparePage } from '@/hooks/usePrepare';
import { askBeforeLeaving } from '@/utils/leaving';

/**
 * The organisation as units, as people, as partnerships and as a drawing: one place in the
 * navigation, with the choice above whichever is open. Only views this person
 * may see are offered; each page still guards itself.
 */
export function OrganisatieWeergaven() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const isPhone = useIsPhone();
  const prepare = usePreparePage();
  const { weergaven, isLoading } = useOrganisatieWeergaven();
  const huidige = weergaveVan(pathname);
  const mag = weergaven.some((w) => w.value === huidige);

  if (!mag && isLoading) return <LoadingSpinner />;
  // The menu always leads to the units; who may not see those starts on what is there.
  if (!mag && huidige === '/organisatie' && weergaven.length > 0) return <Navigate to={weergaven[0].value} replace />;

  const kies = (naar: OrganisatieWeergave) => {
    // The unit someone is looking at goes along to its people or its box on the plate, and back. Not on
    // a phone, where it would open a sheet over the view just chosen.
    const eenheid = isPhone ? null : new URLSearchParams(search).get('eenheid');
    const adres = { pathname: naar, search: eenheid && naar !== '/samenwerkingsverbanden' ? `?eenheid=${encodeURIComponent(eenheid)}` : '' };
    askBeforeLeaving(() => navigate(adres));
  };

  return (
    <nldd-container gap={isPhone ? '12' : '16'}>
      {weergaven.length > 1 && (
        <ViewToggle
          variant="text"
          accessibleLabel="Weergave van de organisatie"
          value={huidige}
          onChange={kies}
          onIntent={(naar) => void prepare(naar)}
          options={weergaven}
        />
      )}
      {!mag && huidige === '/orgplaat' ? (
        <EmptyState icon="tree-structure" title="Geen orgplaat" description="Je hebt geen toegang tot de orgplaat." />
      ) : (
        <Suspense fallback={<LoadingSpinner />}>
          <Outlet />
        </Suspense>
      )}
    </nldd-container>
  );
}
