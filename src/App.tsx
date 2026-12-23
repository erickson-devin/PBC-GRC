import React, { useState, useEffect, useCallback, useRef } from 'react';
import { TenantProvider, useTenant } from './context/TenantContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AssessmentProvider, useAssessment } from './context/AssessmentContext';
import { Header } from './components/layout/Header';
import { MembershipNotices } from './components/layout/MembershipNotices';
import { SuspendedOrganizationNotice } from './components/layout/SuspendedOrganizationNotice';
import { Sidebar } from './components/layout/Sidebar';
import { ComplianceOverview } from './components/dashboard/ComplianceOverview';
import { InspectDocumentModal } from './components/matrix/InspectDocumentModal';
import { EvidencePreviewModal } from './components/common/EvidencePreviewModal';
import { LoginPage } from './components/auth/LoginPage';
import { AuthModal } from './components/auth/AuthModal';
import { PasswordChangeScreen } from './components/auth/PasswordChangeForm';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { LegalModal, LegalTab } from './components/common/LegalModal';
import { OnboardingModal } from './components/onboarding/OnboardingModal';
import { SetupPage } from './pages/SetupPage';
import { ApiClient } from './services/apiClient';
import { ProgramJourneyBar } from './components/journey/ProgramJourneyBar';
import { EnclaveStackSurveyModal } from './components/admin/EnclaveStackSurveyModal';
import { DeferredMount, lazyScreen, preloadScreens } from './components/common/LazyScreen';
import { SCREEN_PRELOAD_DELAY_MS } from './utils/chunkLoad';
import { FirstProgramPrompt } from './components/programs/FirstProgramPrompt';
import { NoProgramNotice } from './components/programs/NoProgramNotice';
import { PROGRAM_SCOPED_TABS, programGate } from './data/programDefaultChoice';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { SessionVerifyingScreen } from './components/auth/SessionVerifyingScreen';
import { UnsavedTextBanner } from './components/auth/UnsavedTextBanner';
import { IdleWarningBanner, SessionLockScreen } from './components/auth/SessionLockScreen';
import { shouldHoldForVerification } from './data/sessionVerification';


import { AppRoute, SIGNED_IN_DEFAULT, initialTabFromUrl, loginHref, resolveRoot, routeAfterSessionEnd, routeFromUrl, safeRedirectTarget } from './utils/appRoute';

// Screens fetched the first time they are shown (and in the background shortly after sign-in): the sign-in page does not download them (#340)
const ControlsList = lazyScreen(() => import('./components/controls/ControlsList').then((m) => m.ControlsList), { name: 'Controls', kind: 'page' });
const SSPBuilder = lazyScreen(() => import('./components/ssp/SSPBuilder').then((m) => m.SSPBuilder), { name: 'SSP Builder', kind: 'page' });
const EvidenceVaultView = lazyScreen(() => import('./components/vault/EvidenceVaultView').then((m) => m.EvidenceVaultView), { name: 'Evidence Vault', kind: 'page' });
const AssessmentGuidanceView = lazyScreen(() => import('./components/guidance/AssessmentGuidanceView').then((m) => m.AssessmentGuidanceView), { name: 'Assessment Guidance', kind: 'page' });
const AuditTrailViewer = lazyScreen(() => import('./components/audit/AuditTrailViewer').then((m) => m.AuditTrailViewer), { name: 'Audit Trail', kind: 'page' });
const AssetInventoryManager = lazyScreen(() => import('./components/telemetry/AssetInventoryManager').then((m) => m.AssetInventoryManager), { name: 'Asset Inventory', kind: 'page' });
const SoftwareInventoryPanel = lazyScreen(() => import('./components/telemetry/SoftwareInventoryPanel').then((m) => m.SoftwareInventoryPanel), { name: 'Software Inventory', kind: 'page' });
const ToolsServicesPage = lazyScreen(() => import('./components/inventory/ToolsServicesPage').then((m) => m.ToolsServicesPage), { name: 'Tools and Services', kind: 'page' });
const ConfigurationResultsView = lazyScreen(() => import('./components/telemetry/ConfigurationResultsView').then((m) => m.ConfigurationResultsView), { name: 'Configuration Results', kind: 'page' });
const EnclaveSettings = lazyScreen(() => import('./components/settings/EnclaveSettings').then((m) => m.EnclaveSettings), { name: 'Settings', kind: 'page' });
const PolicyLibraryView = lazyScreen(() => import('./views/PolicyLibraryView').then((m) => m.PolicyLibraryView), { name: 'Policy Library', kind: 'page' });
const DocumentsPage = lazyScreen(() => import('./components/documents/DocumentsPage').then((m) => m.DocumentsPage), { name: 'Documents', kind: 'page' });
const SspImportView = lazyScreen(() => import('./components/sspImport/SspImportView').then((m) => m.SspImportView), { name: 'SSP Import', kind: 'page' });
const ProgramsPage = lazyScreen(() => import('./components/programs/ProgramsPage').then((m) => m.ProgramsPage), { name: 'Programs', kind: 'page' });
const ResponsibilitiesView = lazyScreen(() => import('./components/assignments/ResponsibilitiesView').then((m) => m.ResponsibilitiesView), { name: 'Responsibilities', kind: 'page' });
const ReviewQueueView = lazyScreen(() => import('./components/reviewQueue/ReviewQueueView').then((m) => m.ReviewQueueView), { name: 'Review queue', kind: 'page' });
const ArtifactExportModal = lazyScreen(() => import('./components/reports/ArtifactExportModal').then((m) => m.ArtifactExportModal), { name: 'Reports and export', kind: 'dialog' });
const TeamSettingsModal = lazyScreen(() => import('./components/settings/TeamSettingsModal').then((m) => m.TeamSettingsModal), { name: 'Team settings', kind: 'dialog' });
const StigAutomationModal = lazyScreen(() => import('./components/stigs/StigAutomationModal').then((m) => m.StigAutomationModal), { name: 'STIG automation', kind: 'dialog' });
const SuperAdminDashboard = lazyScreen(() => import('./components/admin/SuperAdminDashboard').then((m) => m.SuperAdminDashboard), { name: 'Platform administration', kind: 'route' });
const AcceptInvitePage = lazyScreen(() => import('./pages/AcceptInvitePage').then((m) => m.AcceptInvitePage), { name: 'Invitation', kind: 'route' });

const AppContent: React.FC = () => {
  const { activeTab, setActiveTab, isExportModalOpen, setIsExportModalOpen } = useAssessment();
  const { isAuthenticated, mustChangePassword, loading: authLoading, sessionCheck, lock, idleWarning, stayActive } = useAuth();
  const {
    isOnboardingModalOpen,
    setIsOnboardingModalOpen,
    needsOnboarding,
    isTeamModalOpen,
    setIsTeamModalOpen,
    isStigModalOpen,
    setIsStigModalOpen,
    isStackSurveyModalOpen,
    setIsStackSurveyModalOpen,
    programs,
    programsStatus,
    canManagePrograms,
    tenantBlocked,
  } = useTenant();
  // No active program: the pages whose data belongs to a program show a notice instead (the others keep working)
  const programBlocked = PROGRAM_SCOPED_TABS.has(activeTab) && programGate({ programsStatus, programs, canManagePrograms }) !== null;

  // Legal Modal State (Privacy Policy & Terms of Service)
  const [legalModalState, setLegalModalState] = useState<{
    isOpen: boolean;
    tab: LegalTab;
  }>({
    isOpen: false,
    tab: 'privacy',
  });

  const openLegalModal = useCallback((tab: LegalTab = 'privacy') => {
    setLegalModalState({ isOpen: true, tab });
  }, []);

  const closeLegalModal = useCallback(() => {
    setLegalModalState(prev => ({ ...prev, isOpen: false }));
    // If the hash was #privacy or #terms, reset it cleanly
    if (typeof window !== 'undefined' && (window.location.hash === '#privacy' || window.location.hash === '#terms')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  const getRouteFromUrl = (): AppRoute =>
    typeof window === 'undefined'
      ? 'root'
      : routeFromUrl({ pathname: window.location.pathname, hash: window.location.hash, search: window.location.search });

  const [currentRoute, setCurrentRoute] = useState<AppRoute>(getRouteFromUrl);

  // First-time setup. On boot the server says whether this installation still has no administrator; if so EVERY route
  // is the setup wizard, and once an administrator exists the wizard route does not exist any more (it resolves like
  // any unknown path). The server enforces the same rule, so this is only the user-facing half of the lockdown.
  const [setup, setSetup] = useState<{ state: 'checking' | 'required' | 'done'; tokenRequired: boolean }>({ state: 'checking', tokenRequired: false });
  useEffect(() => {
    let cancelled = false;
    ApiClient.getSetupStatus().then((status) => {
      if (cancelled) return;
      setSetup({ state: status?.setupRequired ? 'required' : 'done', tokenRequired: Boolean(status?.tokenRequired) });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Sync route on popstate and hashchange
  useEffect(() => {
    const handleNavigation = () => {
      const hash = window.location.hash.toLowerCase();
      const path = window.location.pathname.toLowerCase();
      if (hash === '#privacy' || path === '/privacy' || path === '/privacy-policy') {
        openLegalModal('privacy');
      } else if (hash === '#terms' || path === '/terms' || path === '/terms-of-service') {
        openLegalModal('terms');
      }

      if (hash === '#settings/team' || hash === '#team' || path.includes('/settings/team')) {
        setIsTeamModalOpen(true);
      }

      const nextRoute = getRouteFromUrl();
      setCurrentRoute(nextRoute);

      // #programs (the switcher's "View All Programs", the profile menu) opens the programs page
      const nextTab = initialTabFromUrl({ pathname: window.location.pathname, hash: window.location.hash });
      if (nextTab) setActiveTab(nextTab);
    };


    // Initial check for deep-linked legal path or hash
    if (typeof window !== 'undefined') {
      const initialHash = window.location.hash.toLowerCase();
      const initialPath = window.location.pathname.toLowerCase();
      if (initialHash === '#privacy' || initialPath === '/privacy' || initialPath === '/privacy-policy') {
        openLegalModal('privacy');
      } else if (initialHash === '#terms' || initialPath === '/terms' || initialPath === '/terms-of-service') {
        openLegalModal('terms');
      }

      // A deep link to the programs page (#programs, /programs)
      const initialTab = initialTabFromUrl({ pathname: window.location.pathname, hash: window.location.hash });
      if (initialTab) setActiveTab(initialTab);
    }

    window.addEventListener('hashchange', handleNavigation);
    window.addEventListener('popstate', handleNavigation);
    return () => {
      window.removeEventListener('hashchange', handleNavigation);
      window.removeEventListener('popstate', handleNavigation);
    };
  }, [openLegalModal, setIsTeamModalOpen, setActiveTab]);

  // Leaving the programs page clears its address, so choosing "View All Programs" again changes the hash and opens it again
  const previousTab = useRef(activeTab);
  useEffect(() => {
    const was = previousTab.current;
    previousTab.current = activeTab;
    if (was === 'programs' && activeTab !== 'programs' && initialTabFromUrl({ pathname: window.location.pathname, hash: window.location.hash })) {
      window.history.replaceState(null, '', '/#app');
    }
  }, [activeTab]);

  useEffect(() => {
    if (setup.state === 'required' && currentRoute !== 'setup') {
      window.history.replaceState(null, '', '/#setup');
      setCurrentRoute('setup');
    } else if (setup.state === 'done' && currentRoute === 'setup') {
      setCurrentRoute('root'); // no wizard once an administrator exists: resolved like any unknown path
    }
  }, [setup.state, currentRoute]);

  // A session that ends on a path route (sign-out, or the server ended it) shows the sign-in screen with its message; replaceState, so Back does not return to the 403
  const wasAuthenticated = useRef(isAuthenticated);
  useEffect(() => {
    const was = wasAuthenticated.current;
    wasAuthenticated.current = isAuthenticated;
    if (!was || isAuthenticated) return;
    const next = routeAfterSessionEnd(currentRoute);
    if (!next) return;
    window.history.replaceState(null, '', '/#login');
    setCurrentRoute(next);
  }, [isAuthenticated, currentRoute]);

  const finishSetup = useCallback(() => {
    setSetup({ state: 'done', tokenRequired: false });
    window.history.replaceState(null, '', '/#app');
    setCurrentRoute('app');
    window.scrollTo({ top: 0 });
  }, []);

  // Unknown paths (and /) never show a page of their own: they go to the app when signed in, to the login page otherwise.
  useEffect(() => {
    if (currentRoute !== 'root' || authLoading || setup.state === 'checking' || shouldHoldForVerification(sessionCheck)) return;
    const next = resolveRoot(isAuthenticated);
    window.history.replaceState(null, '', next === 'app' ? '/#app' : '/#login');
    setCurrentRoute(next);
  }, [currentRoute, authLoading, isAuthenticated, setup.state, sessionCheck]);

  const navigateToApp = useCallback(() => {
    // Always back to the site root: with a path like /login still in the URL, "/login#app" would resolve to the login page
    if (typeof window !== 'undefined') window.history.pushState(null, '', '/#app');
    setCurrentRoute('app');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const navigateToLogin = useCallback((redirectUrl: string = '/app') => {
    if (typeof window !== 'undefined') window.history.pushState(null, '', loginHref(redirectUrl));
    setCurrentRoute('login');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // After sign-in: go where the sign-in page was asked to return to, but only to a same-origin app or admin address
  const navigateAfterSignIn = useCallback((target?: string) => {
    const dest = safeRedirectTarget(target) ?? SIGNED_IN_DEFAULT;
    window.history.replaceState(null, '', dest);
    setCurrentRoute(getRouteFromUrl());
    const tab = initialTabFromUrl({ pathname: window.location.pathname, hash: window.location.hash });
    if (tab) setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [setActiveTab]);

  // Once the signed-in shell is up, fetch every on-demand screen in the background: the app then keeps working if the server is unreachable later
  useEffect(() => {
    if (currentRoute !== 'app' || !isAuthenticated) return;
    const t = window.setTimeout(preloadScreens, SCREEN_PRELOAD_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [currentRoute, isAuthenticated]);

  // Session lock (#163): the opaque overlay hides every route while locked; the warning shows in the last minute before it
  const sessionGuard = isAuthenticated ? (lock ? <SessionLockScreen /> : <IdleWarningBanner secondsLeft={idleWarning} onStay={stayActive} />) : null;

  // A temporary password (administrator reset, or an account created from the command line) must be replaced before anything else:
  // the server refuses every other request until then, so the app is not rendered at all.
  // A reload with a stored session waits for the server's first answer: a session it already ended must not flash the
  // workspace (or the password-change screen) from the cache
  if (shouldHoldForVerification(sessionCheck)) return <SessionVerifyingScreen />;
  if (isAuthenticated && mustChangePassword) return (
    <>
      <PasswordChangeScreen />
      <UnsavedTextBanner />
      {sessionGuard}
    </>
  );

  return (
    <>
      {/* 0a. Waiting for the server to say whether this installation still needs its first administrator */}
      {setup.state === 'checking' && (
        <div role="status" aria-live="polite" className="min-h-screen bg-slate-950 text-slate-400 flex items-center justify-center text-sm">
          Loading…
        </div>
      )}

      {/* 0b. First-time setup wizard (/setup): only exists while there is no administrator */}
      {setup.state === 'required' && currentRoute === 'setup' && (
        <SetupPage tokenRequired={setup.tokenRequired} onFinished={finishSetup} onOpenLegal={openLegalModal} />
      )}

      {/* 0. Resolving /, or an unknown path, to the app or the login page */}
      {setup.state === 'done' && currentRoute === 'root' && (
        <div role="status" aria-live="polite" className="min-h-screen bg-slate-950 text-slate-400 flex items-center justify-center text-sm">
          Loading…
        </div>
      )}

      {/* 1. Standalone Login Page Route */}
      {setup.state === 'done' && currentRoute === 'login' && (
        <LoginPage
          onSuccessRedirect={navigateAfterSignIn}
          onOpenLegal={openLegalModal}
        />
      )}

      {/* 4. Protected Production CMMC Defense Enclave Route (/app or /dashboard) */}
      {setup.state === 'done' && currentRoute === 'app' && (
        <ProtectedRoute onRedirectToLogin={navigateToLogin}>
          <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-brand-500 selection:text-white">
            {/* Top Application Header */}
            <Header />
            <MembershipNotices />

            {/* Main Workspace Layout */}
            <div className="flex-1 flex flex-col md:flex-row max-w-7xl w-full mx-auto">
              {/* Navigation Sidebar */}
              {!tenantBlocked && <Sidebar />}

              {/* Dynamic Tab Content Area */}
              <main id="app-main" tabIndex={-1} className="flex-1 p-4 sm:p-6 lg:p-8 overflow-y-auto min-w-0 focus:outline-none">
                {/* A suspended organization (#416) shows the notice and none of its pages */}
                {tenantBlocked ? <SuspendedOrganizationNotice /> : (
                <>
                {!programBlocked && <ProgramJourneyBar />}
                {programBlocked ? <NoProgramNotice /> : (
                <>
                {activeTab === 'dashboard' && <ComplianceOverview />}
                {(activeTab === 'matrix' || activeTab === 'controls') && <ControlsList />}
                {activeTab === 'assets' && (
                  <div className="space-y-4">
                    {/* Accretion Discovery Engine Banner */}
                    <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-200 text-sm">
                      <span className="flex h-2.5 w-2.5 relative">
                        <span className="animate-ping motion-reduce:hidden absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75" />
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-cyan-500" />
                      </span>
                      <span>
                        <strong className="text-cyan-100">Accretion Discovery Engine:</strong>{' '}
                        Discovery results are ingested at{' '}
                        <code className="px-1.5 py-0.5 rounded bg-cyan-950/60 text-cyan-300 font-mono text-xs">/api/v1/tenants/:id/assets/discovery</code>
                      </span>
                    </div>
                    <AssetInventoryManager />
                    <SoftwareInventoryPanel />
                  </div>
                )}
                {activeTab === 'tools' && <ToolsServicesPage />}
                {activeTab === 'ssp' && <SSPBuilder />}
                {activeTab === 'sspimport' && <SspImportView />}
                {activeTab === 'configresults' && <ConfigurationResultsView />}
                {activeTab === 'policies' && <PolicyLibraryView />}
                {activeTab === 'documents' && <DocumentsPage />}
                {(activeTab === 'evidence' || activeTab === 'vault') && <EvidenceVaultView />}
                {activeTab === 'poam' && <ArtifactExportModal isOpen={true} onClose={() => setActiveTab('dashboard')} initialDocType="POAM" initialTab="poam" embedded />}
                {activeTab === 'export' && <ArtifactExportModal isOpen={true} onClose={() => setActiveTab('dashboard')} embedded />}
                {activeTab === 'rbac' && <TeamSettingsModal isOpen={true} onClose={() => setActiveTab('dashboard')} embedded />}
                {(activeTab === 'audit_logs' || activeTab === 'audit') && <AuditTrailViewer />}
                {activeTab === 'guidance' && <AssessmentGuidanceView />}
                {activeTab === 'settings' && <EnclaveSettings />}
                {activeTab === 'programs' && <ProgramsPage />}
                {activeTab === 'responsibilities' && <ResponsibilitiesView />}
                {activeTab === 'reviewqueue' && <ReviewQueueView />}
                </>
                )}
                </>
                )}
              </main>
            </div>

            {/* Enclave Modals */}
            {!tenantBlocked && (
              <>
                <InspectDocumentModal />
                <EvidencePreviewModal />
              </>
            )}
          </div>
        </ProtectedRoute>
      )}

      {/* 5. Platform administration: tenant provisioning (/admin) */}
      {setup.state === 'done' && currentRoute === 'admin' && (
        <SuperAdminDashboard
          onNavigateToApp={navigateToApp}
          onNavigateToLogin={navigateToLogin}
          onOpenLegal={openLegalModal}
        />
      )}

      {/* 6. Token Acceptance & Onboarding Route (/invite or /accept-invite) */}
      {setup.state === 'done' && currentRoute === 'accept-invite' && (
        <AcceptInvitePage
          onSuccessNavigate={navigateToApp}
          onNavigateToLogin={navigateToLogin}
          onOpenLegal={openLegalModal}
        />
      )}

      {/* Global Authentication, Onboarding, Team Management & Legal Modals */}
      <AuthModal onOpenLegal={openLegalModal} />
      <LegalModal
        isOpen={legalModalState.isOpen}
        initialTab={legalModalState.tab}
        onClose={closeLegalModal}
      />
      {!tenantBlocked && (
        <>
          <OnboardingModal
            isOpen={currentRoute === 'app' && (isOnboardingModalOpen || needsOnboarding)}
            onClose={() => setIsOnboardingModalOpen(false)}
          />
          {/* An organization with no program yet: a write role (Tenant Owner, Admin or MSP Admin) is asked to create the first one (after onboarding) */}
          {currentRoute === 'app' && <FirstProgramPrompt />}
          <DeferredMount when={isTeamModalOpen}>
            <TeamSettingsModal
              isOpen={isTeamModalOpen}
              onClose={() => setIsTeamModalOpen(false)}
            />
          </DeferredMount>
          <DeferredMount when={isStigModalOpen}>
            <StigAutomationModal
              isOpen={isStigModalOpen}
              onClose={() => setIsStigModalOpen(false)}
            />
          </DeferredMount>
          <DeferredMount when={isExportModalOpen}>
            <ArtifactExportModal
              isOpen={isExportModalOpen}
              onClose={() => setIsExportModalOpen(false)}
            />
          </DeferredMount>
          <EnclaveStackSurveyModal
            isOpen={isStackSurveyModalOpen}
            onClose={() => setIsStackSurveyModalOpen(false)}
          />
        </>
      )}
      {/* Unsaved text rescued when the server ended a session (memory only): shown on every route, revealed to the same user only */}
      <UnsavedTextBanner />
      {sessionGuard}
    </>
  );
};

export const App: React.FC = () => {
  return (
    <ErrorBoundary name="Application" variant="root">
      <TenantProvider>
        <AuthProvider>
          <AssessmentProvider>
            <AppContent />
          </AssessmentProvider>
        </AuthProvider>
      </TenantProvider>
    </ErrorBoundary>
  );
};
