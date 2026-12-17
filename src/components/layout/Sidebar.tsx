import React, { useId } from 'react';
import {
  LayoutDashboard,
  CheckSquare,
  FileText,
  BookOpen,
  Layers,
  Building,
  Users,
  ShieldCheck,
  Terminal,
  ExternalLink,
  Server,
  Boxes,
  Package,
  Settings,
  Lock,
  Scroll,
  FileUp,
  ListChecks,
  LibraryBig,
  UserCheck,
  Inbox,
} from 'lucide-react';
import { useAssessment, NavigationTab } from '../../context/AssessmentContext';
import { useProgramSummary } from '../../hooks/useProgramSummary';
import { sidebarRegisterStatus, type SidebarRegisterStatus } from '../../data/sidebarRegisterView';
import { useTenant } from '../../context/TenantContext';
import { FRAMEWORK_REGISTRY } from '../../data/frameworks';
import { frameworkGuidance } from '../../data/frameworkGuidance';
import { BrandLogo } from '../common/BrandLogo';
import { BuildStamp } from '../common/BuildStamp';
import { canRoleReviewSspImports } from '../../utils/roles';
import { roleShortLabel } from '../../data/roleView';
import { programGate } from '../../data/programDefaultChoice';
import { chromeProgramState, noProgramChromeLabel } from '../../data/noProgramChromeView';

// ─── Badge Design System ────────────────────────────────────────────────────
type BadgeVariant = 'neutral' | 'status' | 'accent';

const BADGE_VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: 'bg-slate-800/60 text-slate-300 border border-slate-700/50',
  status:  'bg-cyan-950/40 text-cyan-400 border border-cyan-800/40',
  accent:  'bg-purple-950/40 text-purple-300 border border-purple-800/40',
};

const BADGE_BASE =
  'inline-flex items-center justify-center shrink-0 rounded-full px-2.5 py-0.5 text-xs font-mono tracking-tight leading-none whitespace-nowrap font-medium';

interface SidebarBadgeProps {
  children: React.ReactNode;
  variant?: BadgeVariant;
}

/** Standardized sidebar badge pill with design-system tokens. */
const SidebarBadge: React.FC<SidebarBadgeProps> = ({ children, variant = 'neutral' }) => (
  <span className={`${BADGE_BASE} ${BADGE_VARIANT_CLASSES[variant]}`}>
    {children}
  </span>
);

// ─── Sidebar navigation item types ─────────────────────────────────────────
type SidebarIcon = React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;

interface NavItem {
  id: NavigationTab;
  label: string;
  icon: SidebarIcon;
  badge?: string | number;
  badgeVariant?: BadgeVariant;
  /** Other tabs this entry is the current one for (Deliverables: the POA&M view that deep links open) */
  activeFor?: readonly NavigationTab[];
  /** The register's count and one-line status from the program summary (#358); absent while it is not loaded */
  register?: SidebarRegisterStatus;
}

interface ExternalNavItem {
  kind: 'external';
  label: string;
  icon: SidebarIcon;
  href: string;
  badge?: string;
  badgeVariant?: BadgeVariant;
}

type SidebarItem = NavItem | ExternalNavItem;

interface NavSection {
  title: string;
  items: SidebarItem[];
}

// ─── Component ──────────────────────────────────────────────────────────────
export const Sidebar: React.FC = () => {
  const { activeTab, setActiveTab, metrics, state, frameworkControls } = useAssessment();
  const {
    currentTenant,
    currentRole,
    isSuperAdmin,
    activeFramework,
    activeProgram,
    programs,
    programsStatus,
    canManagePrograms,
  } = useTenant();
  // Before the first program (or with every program archived) the counts, percentages and the progress bar would describe nothing
  const chrome = chromeProgramState({
    serverBacked: !!currentTenant.serverBacked,
    hasActiveProgram: !!activeProgram,
    gate: programGate({ programsStatus, programs, canManagePrograms }),
  });
  const navId = useId();
  // Counts per register (#358): read from the summary the journey bar and the dashboard load; the sidebar never asks the server itself
  const summaryState = useProgramSummary({ passive: true });
  const registers = sidebarRegisterStatus(summaryState.summary, { ready: summaryState.status === 'ready', inProgram: chrome === 'program' });

  const totalControls = frameworkControls.length || metrics.totalControls || 17;
  const guidance = frameworkGuidance(activeFramework);

  // ── Dynamic data bindings ───────────────────────────────────────────────
  const frameworkDef = FRAMEWORK_REGISTRY[activeFramework];
  const familyCount = frameworkDef?.domains
    ? Object.keys(frameworkDef.domains).length
    : 0;
  const evidenceCount = state.evidenceIndex.length;
  const completionLabel = metrics.isSprsReady
    ? '100%'
    : `${metrics.completionPercentage}%`;

  // The install's own configuration scanner console is linked only when VITE_PHOTON_URL names it (#93, #103): there is no built-in URL
  const photonEnv = ((typeof import.meta !== 'undefined' && import.meta.env?.VITE_PHOTON_URL) || '').trim();
  const photonUrl = /^https?:\/\//i.test(photonEnv) ? photonEnv : '';

  // ── Section Definitions ─────────────────────────────────────────────────
  const sections: NavSection[] = [
    {
      title: 'GRC Core',
      items: [
        {
          id: 'dashboard',
          label: 'Compliance Dashboard',
          icon: LayoutDashboard,
        },
        ...(currentTenant.serverBacked ? [{ id: 'responsibilities' as const, label: 'My Responsibilities', icon: UserCheck }] : []),
        // What waits for a person across the staged sources (#365): read-only counts, fetched only when the screen opens
        ...(currentTenant.serverBacked ? [{ id: 'reviewqueue' as const, label: 'Review Queue', icon: Inbox }] : []),
        {
          id: 'matrix',
          label: chrome === 'program' ? `Control Matrix (${totalControls})` : 'Control Matrix',
          icon: CheckSquare,
          badge: chrome === 'program' ? completionLabel : undefined,
          badgeVariant: metrics.isSprsReady ? 'status' : 'neutral',
        },
        {
          id: 'assets',
          label: 'Asset Inventory & Fleet',
          icon: Server,
        },
        {
          id: 'tools',
          label: 'Tools & Services',
          icon: Boxes,
          register: registers.tools,
        },
      ],
    },
    {
      title: 'Automation & Evidence',
      items: [
        { id: 'configresults', label: 'Configuration Results', icon: ListChecks },
        ...(photonUrl ? [{
          kind: 'external',
          label: 'Scanner Console',
          icon: Terminal,
          href: photonUrl,
          badgeVariant: 'status',
        } as ExternalNavItem] : []),
        {
          id: 'evidence',
          label: 'Evidence Vault',
          icon: Lock,
          badge: evidenceCount,
          badgeVariant: 'neutral',
        },
      ],
    },
    {
      title: 'Compliance Documents & Exports',
      items: [
        {
          id: 'documents',
          label: 'Document Register',
          icon: LibraryBig,
          register: registers.documents,
        },
        {
          id: 'policies',
          label: 'Living Policy Library',
          icon: Scroll,
          badge: familyCount > 0 ? `${familyCount} Families` : undefined,
          badgeVariant: 'status',
        },
        {
          id: 'ssp',
          label: 'System Security Plan (SSP)',
          icon: FileText,
          badge: chrome === 'program' ? (metrics.isSprsReady ? 'Audit Ready' : `${metrics.completionPercentage}%`) : undefined,
          badgeVariant: metrics.isSprsReady ? 'status' : 'neutral',
        },
        // Imported plans can contain CUI: not offered to viewers
        ...(canRoleReviewSspImports(currentRole)
          ? [{ id: 'sspimport' as const, label: 'SSP Import', icon: FileUp }]
          : []),
        {
          id: 'export',
          label: 'Deliverables',
          icon: Package,
          activeFor: ['poam'],
        },
      ],
    },
    {
      title: 'Enclave & Administration',
      items: [
        {
          id: 'rbac',
          label: 'Team & Role RBAC',
          icon: Users,
          badge: roleShortLabel(currentRole),
          badgeVariant: 'accent',
          register: registers.rbac,
        },
        {
          id: 'audit_logs',
          label: 'Immutable Audit Trail',
          icon: ShieldCheck,
        },
        {
          id: 'guidance',
          label: 'Framework Guidance & Authority',
          icon: BookOpen,
        },
        {
          id: 'programs',
          label: 'Programs & Boundaries',
          icon: Layers,
        },
        {
          id: 'settings',
          label: 'Enclave Settings',
          icon: Settings,
        },
      ],
    },
  ];

  // ── Helpers ─────────────────────────────────────────────────────────────
  const isExternal = (item: SidebarItem): item is ExternalNavItem =>
    (item as ExternalNavItem).kind === 'external';

  const isActiveItem = (item: NavItem): boolean =>
    activeTab === item.id || (item.activeFor?.includes(activeTab) ?? false);

  const handleExternalClick = (href: string) => {
    window.open(href, '_blank', 'noopener,noreferrer');
  };

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <aside className="no-print w-full md:w-64 bg-slate-900/60 border-r border-slate-800 flex flex-col justify-between p-4 shrink-0 md:sticky md:top-[var(--app-header-h,4.25rem)] md:self-start md:h-[calc(100vh_-_var(--app-header-h,4.25rem))] md:overflow-y-auto md:overscroll-contain">
      <div className="space-y-6">
        {/* Top Branding Block */}
        <button type="button"
          onClick={() => setActiveTab('dashboard')}
          className="w-full text-left px-2 py-1.5 cursor-pointer group flex items-center gap-3 border-b border-slate-800/80 pb-4"
        >
          <BrandLogo size="md" />
          <div className="min-w-0">
            <h2 className="text-xs font-black tracking-tight text-white group-hover:text-cyan-400 transition-colors truncate">
              Event Horizon: Singularity
            </h2>
            <p className="text-xs font-mono text-cyan-400/90 tracking-wider uppercase mt-0.5 truncate">
              Pitch Black Cyber // Singularity GRC
            </p>
          </div>
        </button>

        {/* Navigation: one landmark, a labelled group per section */}
        <nav aria-label="Main" className="space-y-6">
          {sections.map((section, sectionIndex) => {
            const headingId = `${navId}-section-${sectionIndex}`;
            return (
              <div key={section.title} role="group" aria-labelledby={headingId}>
                <p id={headingId} className="text-xs font-semibold tracking-wider text-slate-400 uppercase px-3 mb-2">
                  {section.title}
                </p>
                <div className="space-y-1">
                  {section.items.map((item) => {
                    if (isExternal(item)) {
                      // ── External Link (opens in new tab) ──
                      const Icon = item.icon;
                      return (
                        <button
                          type="button"
                          key={item.label}
                          aria-label={`${item.label} (opens in a new tab)`}
                          onClick={() => handleExternalClick(item.href)}
                          className="w-full flex items-center justify-between min-h-[36px] px-3 py-1.5 rounded-xl font-medium text-sm text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent transition-all text-left group"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <Icon className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                            <span className="truncate">{item.label}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 ml-2">
                            <ExternalLink className="w-3 h-3 text-slate-400 group-hover:text-cyan-400 transition-colors" aria-hidden="true" />
                          </div>
                        </button>
                      );
                    }

                    // ── Internal Tab Navigation ──
                    const navItem = item as NavItem;
                    const Icon = navItem.icon;
                    const isActive = isActiveItem(navItem);
                    const register = navItem.register;

                    return (
                      <button
                        type="button"
                        key={navItem.id}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => { if (!isActive) setActiveTab(navItem.id); }}
                        className={`w-full flex items-center justify-between min-h-[36px] px-3 py-1.5 rounded-xl font-medium text-sm transition-all text-left ${
                          isActive
                            ? 'bg-brand-600/15 text-brand-400 border border-brand-500/30 shadow-sm shadow-brand-500/10'
                            : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-brand-400' : 'text-slate-400'}`} aria-hidden="true" />
                          <span className="min-w-0 flex flex-col">
                            <span className="truncate">{navItem.label}</span>
                            {register && (
                              <span className={`text-xs font-normal leading-snug ${register.attention ? 'text-amber-300' : 'text-slate-400'}`}>
                                <span className="sr-only">, </span>{register.status}
                              </span>
                            )}
                          </span>
                        </div>
                        {register && register.count !== null ? (
                          <div className="shrink-0 ml-2">
                            <SidebarBadge>
                              <span aria-hidden="true">{register.count}</span>
                              <span className="sr-only">, {register.countText}</span>
                            </SidebarBadge>
                          </div>
                        ) : navItem.badge !== undefined && (
                          <div className="shrink-0 ml-2">
                            <SidebarBadge variant={navItem.badgeVariant}>
                              {navItem.badge}
                            </SidebarBadge>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Super Admin Operator Access */}
        {isSuperAdmin && (
          <div>
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined') window.location.hash = 'admin';
              }}
              className="w-full flex items-center justify-between min-h-[36px] px-3 py-1.5 rounded-xl font-bold text-xs text-amber-300 hover:text-amber-200 hover:bg-amber-950/40 border border-amber-500/30 transition-all text-left shadow-sm"
            >
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-4 h-4 text-amber-400" aria-hidden="true" />
                <span>Super Admin Portal</span>
              </div>
              <span className="inline-flex items-center justify-center shrink-0 rounded-full px-2.5 py-0.5 text-xs uppercase font-mono tracking-tight leading-none whitespace-nowrap bg-amber-500/20 text-amber-300 border border-amber-500/30">
                /admin
              </span>
            </button>
          </div>
        )}

        {/* Active Client Organization Context Card */}
        <div className="hidden md:block p-3.5 rounded-2xl bg-slate-850 border border-slate-800/80 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase text-slate-400 flex items-center gap-1.5">
              <Building className="w-3.5 h-3.5 text-brand-400" />
              Active Tenant
            </span>
            <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-slate-800 text-brand-300">
              {currentTenant.cageCode || 'CAGE'}
            </span>
          </div>

          <div className="text-xs text-slate-300">
            <p className="font-bold truncate text-white">{currentTenant.name}</p>
            <p className="text-xs text-slate-400 truncate mt-0.5">
              {currentTenant.systemName}
            </p>
          </div>

          {chrome === 'program' && (
            <>
              <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-xs">
                <span className="text-slate-400">Controls Met</span>
                <span className="font-semibold text-white">
                  {metrics.metCount} / {metrics.totalControls}
                </span>
              </div>

              <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 rounded-full ${
                    metrics.isSprsReady ? 'bg-emerald-500' : 'bg-brand-500'
                  }`}
                  style={{ width: `${metrics.completionPercentage}%` }}
                />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Footer Info */}
      <div className="hidden md:block pt-4 border-t border-slate-800/80 text-xs text-slate-400 space-y-1">
        {chrome === 'program' ? (
          <>
            <p className="flex items-center gap-1">
              <Layers className="w-3.5 h-3.5 text-slate-400" />
              <span>Framework: {guidance.authority}</span>
            </p>
            <p>{totalControls} Controls • {guidance.poamPermitted ? 'Time-Bounded POA&Ms' : 'Zero POA&Ms Allowed'}</p>
          </>
        ) : (
          <p>{noProgramChromeLabel(chrome)}</p>
        )}
        <BuildStamp />
      </div>
    </aside>
  );
};
