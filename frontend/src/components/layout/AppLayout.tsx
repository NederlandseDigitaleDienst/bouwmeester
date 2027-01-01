import { Suspense, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { PhoneNavBar } from './PhoneNavBar';
import { ChatPanel } from '@/components/chat/ChatPanel';
import { SearchModal } from '@/components/search/SearchModal';
import { useUIStore } from '@/store/ui';
import { useIsMobile, useIsPhone } from '@/hooks/useMediaQuery';
import { useKeyboardOpen } from '@/hooks/useKeyboardOpen';
import { usePreparePages } from '@/hooks/usePrepare';
import { useBrowserNotifications } from '@/hooks/useBrowserNotifications';
import { useInspectorSheet } from '@/hooks/useInspectorSheet';
import { useAuth } from '@/contexts/AuthContext';
import { OnboardingBanner } from '@/components/onboarding/OnboardingBanner';
import { OnboardingModal } from '@/components/onboarding/OnboardingModal';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { GlobalDropOverlay } from '@/components/common/GlobalDropOverlay';
import { FileActionChooser } from '@/components/common/FileActionChooser';
import { useGlobalFileDropContext } from '@/hooks/useGlobalFileDropContext';
import { orUndef } from '@/components/nldd/events';
import { NlddButton } from '@/components/nldd/NlddButton';

/** The subset of nldd-navigation-split-view's imperative API we drive. */
type SplitViewElement = HTMLElement & {
  showPrimarySidebarSheet?: () => Promise<void>;
  hidePrimarySidebarSheet?: () => void;
};

function PlacementBanner() {
  const { person } = useAuth();
  const [showReRequest, setShowReRequest] = useState(false);

  if (!person?.needs_placement) return null;

  // User's last request was denied — show re-request option
  if (person.placement_denied) {
    return (
      <>
        <nldd-banner variant="critical" size="sm" text="Je teamverzoek is afgewezen.">
          <div slot="actions">
            <NlddButton
              text="Opnieuw aanvragen"
              variant="critical-tinted"
              size="sm"
              onClick={() => setShowReRequest(true)}
            />
          </div>
        </nldd-banner>
        {showReRequest && <OnboardingModal onClose={() => setShowReRequest(false)} />}
      </>
    );
  }

  // User has a pending request
  if (person.has_pending_placement) {
    return (
      <nldd-banner
        variant="warning"
        size="sm"
        text="Je teamverzoek ligt bij een leidinggevende of beheerder. Je kunt intussen gewoon verder."
      />
    );
  }

  // Never asked, or the placement ended. An admin works without a team as well.
  if (person.is_admin) return null;
  return (
    <>
      <nldd-banner variant="accent" size="sm" text="Je zit nog niet in een team.">
        <div slot="actions">
          <NlddButton text="Team aanvragen" variant="neutral-tinted" size="sm" onClick={() => setShowReRequest(true)} />
        </div>
      </nldd-banner>
      {showReRequest && <OnboardingModal onClose={() => setShowReRequest(false)} />}
    </>
  );
}

export function AppLayout() {
  const isMobile = useIsMobile();
  const isPhone = useIsPhone();
  const keyboardOpen = useKeyboardOpen();
  const location = useLocation();
  const {
    mobileSidebarOpen,
    setMobileSidebarOpen,
    sidebarOpen,
    chatOpen,
    setChatOpen,
    searchModalOpen,
    setSearchModalOpen,
  } = useUIStore();
  const { isDragging } = useGlobalFileDropContext();
  const splitViewRef = useRef<HTMLElement>(null);

  // The split view owns the sidebar sheet on narrow screens. Mirror our store
  // onto it rather than rendering a second overlay of our own: it handles the
  // backdrop, the focus trap and Escape itself.
  useEffect(() => {
    const el = splitViewRef.current as SplitViewElement | null;
    if (!el || !isMobile) return;
    if (mobileSidebarOpen) void el.showPrimarySidebarSheet?.();
    else el.hidePrimarySidebarSheet?.();
  }, [mobileSidebarOpen, isMobile]);

  // The split view closes the sheet itself on Escape or a backdrop click and
  // dispatches nothing, so the store would stay stuck on "open" and the next
  // toggle would appear dead. Watch the underlying <dialog> instead.
  useEffect(() => {
    const el = splitViewRef.current as SplitViewElement | null;
    if (!el || !isMobile || !mobileSidebarOpen) return;

    const dialog = el.shadowRoot?.querySelector('dialog');
    if (!dialog) return;

    const onClose = () => setMobileSidebarOpen(false);
    dialog.addEventListener('close', onClose);
    return () => dialog.removeEventListener('close', onClose);
  }, [isMobile, mobileSidebarOpen, setMobileSidebarOpen]);

  const setInspectorHost = useUIStore((s) => s.setInspectorHost);
  useEffect(() => {
    setInspectorHost(splitViewRef.current);
    return () => setInspectorHost(null);
  }, [setInspectorHost]);

  useInspectorSheet(splitViewRef, chatOpen, setChatOpen);
  usePreparePages();
  useBrowserNotifications();

  // Global "/" shortcut to open search modal (unless on /search page)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !(document.activeElement instanceof HTMLInputElement) &&
        !(document.activeElement instanceof HTMLTextAreaElement) &&
        !(document.activeElement as HTMLElement)?.isContentEditable
      ) {
        // On /search page, the page handles "/" itself (focuses input)
        if (location.pathname === '/search') return;
        e.preventDefault();
        setSearchModalOpen(true);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [location.pathname, setSearchModalOpen]);

  return (
    <>
      <nldd-skip-link href="#main-content" text="Direct naar de inhoud" />
      <nldd-shell background="tinted">
        <nldd-bar-split-view>
          <nldd-navigation-split-view
            slot="main"
            ref={splitViewRef}
            primary-sidebar-accessible-label="Navigatie"
            inspector-accessible-label="Assistent"
            /* Below lg the split view moves the sidebar into a sheet itself, so
               this layout needs no overlay of its own. */
            primary-sidebar-as-sheet={orUndef(isMobile)}
            /* The width of the sidebar column lives on the split view, not on the
               pane. Its shadow DOM wraps the pane in a div whose width is entirely
               `min-width: var(--_navigation-split-view-primary-sidebar-min-width)` with flex-shrink: 0,
               so a width set on the pane itself only shrinks the pane INSIDE a
               wrapper that stays 320px — the icons narrow, the column does not,
               and the main content never moves left.
               The component's own stylesheet marks this variable as the way in
               ("read by JS via getComputedStyle in firstUpdated"), so overriding
               it here is the intended seam rather than reaching into the shadow
               DOM. */
            style={
              {
                // nldd-lint-disable-next-line local-variable-no-override -- the split view has no attribute for the width of the sidebar (design-system#101)
                '--_navigation-split-view-primary-sidebar-min-width': sidebarOpen || isMobile ? '240px' : '60px',
                // The assistant keeps the width it has; a detail needs more.
                // nldd-lint-disable-next-line local-variable-no-override -- the split view has no attribute for the width of the inspector either
                ...(chatOpen ? {} : { '--_navigation-split-view-inspector-min-width': 'clamp(480px, 34vw, 640px)' }),
                transition: 'none',
              } as React.CSSProperties
            }
          >
            {/* A phone has PhoneNavBar and the page behind Meer instead. */}
            {!isPhone && (
              <nldd-page slot="primary-sidebar" background="tinted" sticky-header sticky-footer={orUndef(!isMobile)} accessible-label="Navigatie">
                <Sidebar mobile={isMobile} />
              </nldd-page>
            )}

            <nldd-page slot="main" landmarks="page" sticky-header={orUndef(isPhone)}>
              <div slot="header">
                <Header />
                <PlacementBanner />
                <OnboardingBanner />
              </div>
              <nldd-container id="main-content" padding="16" md-padding="24">
                <Suspense fallback={<LoadingSpinner />}>
                  <Outlet />
                </Suspense>
              </nldd-container>
            </nldd-page>

            {/* The inspector is the lowest-priority pane, so it is the first the
                split view takes out of the row when space runs short. The effect
                above then opens it as a sheet. */}
            {chatOpen && (
              <nldd-page slot="inspector" background="base" sticky-header accessible-label="Assistent">
                <ChatPanel />
              </nldd-page>
            )}
          </nldd-navigation-split-view>
          {/* After main in the HTML, so it sits at the bottom of the screen. Not
              on top of the keyboard, where it takes room from what you type.
              It stays under the open assistant, which covers it anyway: the
              split view takes the height of the bar off the pane in the sheet,
              and without it the pane is taller than the sheet and the field
              drops out of view. */}
          {isPhone && (
            <nldd-container slot="toolbar-sm" hidden={orUndef(keyboardOpen && !chatOpen)}>
              <PhoneNavBar />
            </nldd-container>
          )}
        </nldd-bar-split-view>
      </nldd-shell>

      {/* Overlays live at the document root. Left as light-DOM siblings of the
          split view they get slotted into the main pane and steal its height. */}
      <SearchModal open={searchModalOpen} onClose={() => setSearchModalOpen(false)} />
      <GlobalDropOverlay visible={isDragging} />
      <FileActionChooser />
    </>
  );
}
