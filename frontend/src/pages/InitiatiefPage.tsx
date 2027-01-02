import { LeesKolom } from '@/components/common/LeesKolom';
import { useRecent } from '@/hooks/useRecent';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { SectionTabs } from '@/components/common/SectionTabs';
import { usePrepareInitiatiefTab } from '@/hooks/usePrepare';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useInitiatief } from '@/hooks/useInitiatieven';
import { InitiatiefLeads } from '@/components/initiatieven/InitiatiefLeads';
import { InitiatiefCasussen } from '@/components/casussen/InitiatiefCasussen';
import { InitiatiefUpdates } from '@/components/initiatieven/InitiatiefUpdates';
import { MensenEnRollen } from '@/components/initiatieven/MensenEnRollen';
import { InitiatiefSignalen } from '@/components/initiatieven/InitiatiefSignalen';
import { InitiatiefInstellingen } from '@/components/initiatieven/InitiatiefInstellingen';
import {
  formerTabTarget,
  initiatiefPath,
  isInitiatiefTab,
  type InitiatiefTab,
} from '@/utils/initiatiefRoutes';
import type { InitiatiefDetail } from '@/types';

const TAB_LABELS: Record<InitiatiefTab, string> = {
  leads: 'Leads',
  // Het casusbord heet de RegelReis; de route blijft /casussen.
  casussen: 'RegelReis',
  updates: 'Updates',
  mensen: 'Mensen',
  signalen: 'Signalen',
  instellingen: 'Instellingen',
};

/**
 * The tabs this person gets. Ordered by how often they are used: the leads
 * daily, updates weekly, people and signals now and then, settings once.
 * A viewer changes nothing, so has no settings tab. Casussen only when the
 * initiatief works with casussen (a switch in the settings, off by default);
 * the backlog and the RegelRitme are views of that tab. The roles have a
 * switch of their own and are a view of Mensen.
 */
function visibleTabs(initiatief: InitiatiefDetail): InitiatiefTab[] {
  const canEdit =
    initiatief.access_level === 'eigenaar' || initiatief.access_level === 'contributor';
  const tabs: InitiatiefTab[] = ['leads'];
  if (initiatief.casussen_enabled) tabs.push('casussen');
  tabs.push('updates', 'mensen', 'signalen');
  if (canEdit) tabs.push('instellingen');
  return tabs;
}

/**
 * One initiatief, with its work split over tabs. This replaces the settings
 * modal on the old leads page, which had grown to hold everything but the
 * leads themselves. The tab is part of the path, so each one can be linked.
 */
export function InitiatiefPage() {
  const { id, tab } = useParams<{ id: string; tab?: string }>();
  const navigate = useNavigate();
  const prepareTab = usePrepareInitiatiefTab(id);
  const { search } = useLocation();
  const phone = useIsPhone();
  const { data: initiatief, isLoading, isError } = useInitiatief(id);
  useRecent(initiatiefPath(id ?? ''), initiatief?.naam, 'Initiatief');

  if (isLoading) {
    return (
      <nldd-container layout="row" horizontal-alignment="center" padding="48">
        <LoadingSpinner />
      </nldd-container>
    );
  }
  if (!id || isError || !initiatief) {
    return (
      <nldd-container padding="48" horizontal-alignment="center">
        <nldd-text size="sm" color="secondary" horizontal-alignment="center">
          <p>Initiatief niet gevonden, of je hebt er geen toegang toe.</p>
        </nldd-text>
      </nldd-container>
    );
  }

  const former = formerTabTarget(id, tab, search);
  if (former) return <Navigate to={former} replace />;

  const tabs = visibleTabs(initiatief);
  const activeTab: InitiatiefTab | null = tab === undefined ? 'leads' : isInitiatiefTab(tab) ? tab : null;
  if (!activeTab || !tabs.includes(activeTab)) {
    return <Navigate to={initiatiefPath(id)} replace />;
  }

  // Op de telefoon is één casus een eigen scherm, met de weg terug in de titelbalk.
  const params = new URLSearchParams(search);
  const opCasus = phone && activeTab === 'casussen' && params.has('casus') && ['casus', null].includes(params.get('weergave'));

  // Twee lagen: waar (de tabs) en wat (de inhoud van de tab). De naam en de
  // publieke link staan in de kop van de app (de naam, met een terugknop naar Initiatieven); terug
  // naar het overzicht gaat via Initiatieven in de zijbalk, en de beschrijving
  // staat bij de instellingen.
  return (
    <nldd-container gap="24" sm-gap="16">
      {!opCasus && <SectionTabs
        value={activeTab}
        options={tabs.map((t) => ({ value: t, label: TAB_LABELS[t] }))}
        onChange={(next) => navigate(initiatiefPath(id, next))}
        accessibleLabel="Onderdeel"
        onIntent={prepareTab}
      />}

      {/* Keyed on the initiatief, so switching between two of them does not
          carry a half-typed form or a filter from one into the other. */}
      <nldd-container key={initiatief.id}>
        {activeTab === 'leads' && <InitiatiefLeads initiatiefId={initiatief.id} />}
        {activeTab === 'casussen' && <InitiatiefCasussen initiatiefId={initiatief.id} />}
        {activeTab === 'updates' && <TabBody><InitiatiefUpdates initiatief={initiatief} /></TabBody>}
        {activeTab === 'mensen' && <TabBody><MensenEnRollen initiatief={initiatief} /></TabBody>}
        {activeTab === 'signalen' && <TabBody><InitiatiefSignalen initiatief={initiatief} /></TabBody>}
        {activeTab === 'instellingen' && <TabBody><InitiatiefInstellingen initiatief={initiatief} /></TabBody>}
      </nldd-container>
    </nldd-container>
  );
}

/**
 * The leads need the full width for the board; the other tabs are forms and
 * lists, which read badly stretched across a wide screen.
 */
function TabBody({ children }: { children: React.ReactNode }) {
  return (
    <LeesKolom>{children}</LeesKolom>
  );
}
