import { MeerPage } from '@/pages/MeerPage';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/queryClient';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { CurrentPersonProvider } from '@/contexts/CurrentPersonContext';
import { VocabularyProvider } from '@/contexts/VocabularyContext';
import { loadRichTextEditor } from '@/components/nldd/loadRichTextEditor';
import { TaskDetailProvider } from '@/contexts/TaskDetailContext';
import { OpNaamProvider } from '@/contexts/OpNaamContext';
import { NodeDetailProvider } from '@/contexts/NodeDetailContext';
import { OpdrachtDetailProvider } from '@/contexts/OpdrachtDetailContext';
import { OpdrachtCreateProvider } from '@/contexts/OpdrachtCreateContext';
import { LeadDetailProvider } from '@/contexts/LeadDetailContext';
import { SamenwerkingsverbandDetailProvider } from '@/contexts/SamenwerkingsverbandDetailContext';
import { PersonDetailProvider } from '@/contexts/PersonDetailContext';
import { ChatProvider } from '@/contexts/ChatContext';
import { GlobalFileDropProvider } from '@/contexts/GlobalFileDropContext';
import { ToastProvider } from '@/contexts/ToastContext';
import { DetailModals } from '@/components/common/DetailModals';
import { AppLayout } from '@/components/layout/AppLayout';
import { OrganisatieWeergaven } from '@/components/organisatie/OrganisatieWeergaven';
import { KamerWeergaven } from '@/components/parlementair/KamerWeergaven';
import { EENHEID_PATH } from '@/utils/navigation';
import { InboxPage } from '@/pages/InboxPage';
import { TasksPage } from '@/pages/TasksPage';
import { takeRememberedPage } from '@/utils/returnAfterLogin';
import { LeadsRedirect } from '@/pages/LeadsRedirect';
import { NodeRedirect } from '@/pages/NodeRedirect';
import { SmoelenboekRedirect } from '@/pages/SmoelenboekRedirect';
import { SearchRedirect } from '@/pages/SearchRedirect';
import { SamenwerkingsverbandRedirect } from '@/pages/SamenwerkingsverbandRedirect';
import { openSteps, useAppGeopend } from '@/hooks/useAppGeopend';
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard';
import { Suspense, useEffect, useState } from 'react';
import { lazyPage, preloadPages } from '@/utils/lazyPage';
import { LoginPage } from '@/pages/LoginPage';
import { AccessDeniedPage } from '@/pages/AccessDeniedPage';
import { ReloadPrompt } from '@/components/common/ReloadPrompt';
import { NlddButton } from '@/components/nldd/NlddButton';

// Every page is a file of its own: the first screen does not wait for the others.
// Once it is there the rest follows in the background (preloadPages).
const CorpusPage = lazyPage(() => import('@/pages/CorpusPage').then((m) => m.CorpusPage));
const MensenPage = lazyPage(() => import('@/pages/MensenPage').then((m) => m.MensenPage));
const OrganisatiePage = lazyPage(() => import('@/pages/OrganisatiePage').then((m) => m.OrganisatiePage));
const ParlementairPage = lazyPage(() => import('@/pages/ParlementairPage').then((m) => m.ParlementairPage));
const DebattenPage = lazyPage(() => import('@/pages/DebattenPage').then((m) => m.DebattenPage));
const OpdrachtenPage = lazyPage(() => import('@/pages/OpdrachtenPage').then((m) => m.OpdrachtenPage));
const SamenwerkingsverbandenPage = lazyPage(() => import('@/pages/SamenwerkingsverbandenPage').then((m) => m.SamenwerkingsverbandenPage));
const OrgPlaatPage = lazyPage(() => import('@/pages/OrgPlaatPage').then((m) => m.OrgPlaatPage));
const AdminPage = lazyPage(() => import('@/pages/AdminPage').then((m) => m.AdminPage));
const DocsPage = lazyPage(() => import('@/pages/DocsPage').then((m) => m.DocsPage));
const InstellingenPage = lazyPage(() => import('@/pages/InstellingenPage').then((m) => m.InstellingenPage));
const InitiatievenPage = lazyPage(() => import('@/pages/InitiatievenPage').then((m) => m.InitiatievenPage));
const InitiatiefPage = lazyPage(() => import('@/pages/InitiatiefPage').then((m) => m.InitiatiefPage));
const ShareTargetPage = lazyPage(() => import('@/pages/ShareTargetPage').then((m) => m.ShareTargetPage));
const PublicInitiatiefPage = lazyPage(() => import('@/pages/PublicInitiatiefPage').then((m) => m.PublicInitiatiefPage));
const OrgPlaatEditPage = lazyPage(() => import('@/pages/OrgPlaatEditPage').then((m) => m.default));

/**
 * A state that owns the whole viewport: the auth check running, or failing.
 * These render before the app shell exists, so they bring their own.
 */
function FullScreenState({ tinted, children }: { tinted?: boolean; children: React.ReactNode }) {
  return (
    <nldd-shell background={tinted ? 'tinted' : 'base'}>
      <nldd-container min-height="100vh" padding="16" horizontal-alignment="center" vertical-alignment="center">
        {children}
      </nldd-container>
    </nldd-shell>
  );
}

function AuthGate({ children }: { children: React.ReactNode }) {
  const { loading, authenticated, oidcConfigured, error, accessDenied, deniedEmail } = useAuth();

  if (loading) {
    return (
      <FullScreenState>
        <nldd-inline-dialog variant="loading" text="Laden..." />
      </FullScreenState>
    );
  }

  // Show error state when auth status check failed
  if (error) {
    return (
      <FullScreenState tinted>
        <nldd-container max-width="400px" padding="16">
          <nldd-inline-dialog
            variant="alert"
            icon="exclamation-triangle"
            text="Geen verbinding"
            supporting-text={error}
          >
            <NlddButton
              slot="actions"
              text="Opnieuw proberen"
              variant="primary"
              onClick={() => window.location.reload()}
            />
          </nldd-inline-dialog>
        </nldd-container>
      </FullScreenState>
    );
  }

  // If access was denied by the whitelist, show access denied page
  if (accessDenied) {
    return <AccessDeniedPage email={deniedEmail} />;
  }

  // If OIDC is configured and user is not authenticated, show login
  if (oidcConfigured && !authenticated) {
    return <LoginPage />;
  }

  // No OIDC configured (local dev) or authenticated — continue
  return <>{children}</>;
}

/** After a login: on to the page someone came for. */
function ReturnAfterLogin() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  useEffect(() => {
    const page = takeRememberedPage();
    if (page && pathname === '/') navigate(page, { replace: true });
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

function OnboardingGate({ children }: { children: React.ReactNode }) {
  const { oidcConfigured, authenticated, person: authPerson } = useAuth();

  const allFeatures = (oidcConfigured && authenticated)
    ? (authPerson?.onboarding_features ?? [])
    : [];

  useAppGeopend(authenticated);

  // Only blocking features trigger the wizard modal.
  const features = openSteps(allFeatures);

  // Once the app is on screen it stays: a step that comes up later waits in
  // OnboardingBanner, so nobody loses what they were doing.
  const [started, setStarted] = useState(false);
  // The app is a suggestion: last in a wizard that is open anyway, and on its
  // own in the banner.
  const [wizard, setWizard] = useState(false);
  const opens = features.some((f) => f.key !== 'app');
  if (!started && !wizard && opens) setWizard(true);
  const done = features.length === 0 || (!wizard && !opens);
  if (!started && done) setStarted(true);
  if (started || done) return <>{children}</>;

  return <OnboardingWizard features={features} />;
}

function TakenRedirect() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: '/tasks', search }} replace />;
}

function AuthenticatedApp() {
  useEffect(() => preloadPages(loadRichTextEditor), []);
  return (
    <AuthProvider>
      <AuthGate>
        {/* Around the gate: the photo step shows the person's own photo. */}
        <CurrentPersonProvider>
        <OnboardingGate>
          <VocabularyProvider>
          <GlobalFileDropProvider>
            {/* Around the chat: the assistant knows which node is open. */}
            <NodeDetailProvider>
            <ChatProvider>
            <TaskDetailProvider>
            <OpNaamProvider>
            <OpdrachtCreateProvider>
            <OpdrachtDetailProvider>
            <LeadDetailProvider>
            <PersonDetailProvider>
            <SamenwerkingsverbandDetailProvider>
              <Routes>
                <Route element={<AppLayout />}>
                  <Route path="/" element={<InboxPage />} />
                  <Route path="/meer" element={<MeerPage />} />
                  <Route path="/corpus" element={<CorpusPage />} />
                  <Route path="/nodes/:id" element={<NodeRedirect />} />
                  <Route path="/tasks" element={<TasksPage />} />
                  {/* Links in older Mattermost messages. */}
                  <Route path="/taken" element={<TakenRedirect />} />
                  <Route element={<OrganisatieWeergaven />}>
                    <Route path="/organisatie" element={<OrganisatiePage />} />
                    <Route path="/people" element={<MensenPage />} />
                    <Route path="/samenwerkingsverbanden" element={<SamenwerkingsverbandenPage />} />
                    {/* Part of Mensen now; older links and bookmarks. */}
                    <Route path="/smoelenboek" element={<SmoelenboekRedirect />} />
                    <Route path="/orgplaat/:slug?" element={<OrgPlaatPage />} />
                  </Route>
                  {/* A tab of Taken now; older links and bookmarks. */}
                  <Route path="/eenheid-overzicht" element={<Navigate to={EENHEID_PATH} replace />} />
                  <Route path="/search" element={<SearchRedirect />} />
                  <Route element={<KamerWeergaven />}>
                    <Route path="/parlementair" element={<ParlementairPage />} />
                    <Route path="/debatten" element={<DebattenPage />} />
                  </Route>
                  <Route path="/opdrachten" element={<OpdrachtenPage />} />
                  <Route path="/orgplaat/:slug/bewerken" element={<OrgPlaatEditPage />} />
                  <Route path="/samenwerkingsverbanden/:id" element={<SamenwerkingsverbandRedirect />} />
                  <Route path="/admin" element={<AdminPage />} />
                  <Route path="/auditlog" element={<Navigate to="/admin?tab=auditlog" replace />} />
                  <Route path="/docs" element={<DocsPage />} />
                  <Route path="/instellingen" element={<InstellingenPage />} />
                  <Route path="/initiatieven" element={<InitiatievenPage />} />
                  <Route path="/initiatieven/:id/:tab?" element={<InitiatiefPage />} />
                  <Route path="/leads" element={<LeadsRedirect />} />
                  <Route path="/share-target" element={<ShareTargetPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
              <DetailModals />
              <ReturnAfterLogin />
            </SamenwerkingsverbandDetailProvider>
            </PersonDetailProvider>
            </LeadDetailProvider>
            </OpdrachtDetailProvider>
            </OpdrachtCreateProvider>
            </OpNaamProvider>
            </TaskDetailProvider>
          </ChatProvider>
            </NodeDetailProvider>
          </GlobalFileDropProvider>
          </VocabularyProvider>
        </OnboardingGate>
        </CurrentPersonProvider>
      </AuthGate>
    </AuthProvider>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <ReloadPrompt />
        <BrowserRouter>
          <Routes>
            <Route
              path="/c/:slug"
              element={
                <Suspense>
                  <PublicInitiatiefPage />
                </Suspense>
              }
            />
            <Route path="*" element={<AuthenticatedApp />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}
