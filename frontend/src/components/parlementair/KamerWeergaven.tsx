import { Suspense } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { ViewToggle } from '@/components/common/ViewToggle';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { askBeforeLeaving } from '@/utils/leaving';

const WEERGAVEN = [
  { value: '/parlementair', label: 'Kamerstukken' },
  { value: '/debatten', label: 'Debatten' },
] as const;

/**
 * The documents and the debates of parliament: one place in the navigation,
 * with the choice above whichever is open. The same shape as
 * `OrganisatieWeergaven`; the paths stayed, so old links keep working.
 */
export function KamerWeergaven() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isPhone = useIsPhone();

  return (
    <nldd-container gap={isPhone ? '12' : '16'}>
      <ViewToggle<(typeof WEERGAVEN)[number]['value']>
        variant="text"
        accessibleLabel="Weergave van de Kamer"
        value={pathname.startsWith('/debatten') ? '/debatten' : '/parlementair'}
        onChange={(naar) => askBeforeLeaving(() => navigate(naar))}
        options={[...WEERGAVEN]}
      />
      <Suspense fallback={<LoadingSpinner />}>
        <Outlet />
      </Suspense>
    </nldd-container>
  );
}
