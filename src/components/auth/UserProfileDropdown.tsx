import React, { useState, useRef, useEffect, useId } from 'react';
import {
  Shield,
  Lock,
  ChevronDown,
  Building2,
  Settings,
  Key,
  LogOut,
  Users,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTenant } from '../../context/TenantContext';
import { ROLE_LABELS } from '../../utils/roles';
import { ROLE_SHORT_LABELS, SIMULATED_ROLES } from '../../data/roleView';
import { RoleBadge } from '../common/RoleBadge';
import { AccountSettingsModal } from './AccountSettingsModal';
import { ApiTokensModal } from './ApiTokensModal';
import { VmRemediationModal } from '../telemetry/VmRemediationModal';
import { useEscapeKey } from '../../hooks/useEscapeKey';

export const UserProfileDropdown: React.FC = () => {
  const { currentUser, logout, lockSession } = useAuth();
  const {
    currentTenant,
    currentRole,
    switchUserRole,
    canManageTenant,
    setIsTeamModalOpen,
    isSuperAdmin,
  } = useTenant();


  const [isOpen, setIsOpen] = useState(false);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [isTokensModalOpen, setIsTokensModalOpen] = useState(false);
  const [isRemediationOpen, setIsRemediationOpen] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  // Closes the menu and puts focus back on its button: a dialog opened from an item then returns focus there when it closes
  const closeMenu = () => {
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  // Escape closes the menu (a dialog opened on top registers later, so Escape closes that first)
  useEscapeKey(closeMenu, isOpen);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <>
      <div className="relative" ref={menuRef}>
        {/* User Button */}
        <button
          type="button"
          ref={triggerRef}
          onClick={() => setIsOpen(prev => !prev)}
          aria-expanded={isOpen}
          aria-controls={isOpen ? menuId : undefined}
          className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-750 border border-slate-700 hover:border-slate-600 transition-all text-left shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          title="User Profile & Identity Session"
        >
          {/* Avatar */}
          <div aria-hidden="true" className="w-7 h-7 rounded-lg bg-gradient-to-tr from-brand-600 to-indigo-600 flex items-center justify-center text-white text-xs font-bold shrink-0 shadow-sm">
            {currentUser.name ? currentUser.name.charAt(0).toUpperCase() : 'U'}
          </div>

          <span className="sr-only lg:hidden">Account menu</span>

          {/* User Email & Role */}
          <div className="hidden lg:block text-left max-w-[170px]">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-white truncate">
                {currentUser.name}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <span className="truncate max-w-[90px]">{currentTenant.name}</span>
              <span className="text-slate-400">•</span>
              <span className="text-brand-300 font-medium">{ROLE_LABELS[currentRole] ?? currentRole}</span>
            </div>
          </div>

          <ChevronDown aria-hidden="true" className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </button>

        {/* Dropdown Menu */}
        {isOpen && (
          <div id={menuId} className="absolute right-0 mt-2 w-72 rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl z-50 overflow-hidden animate-fadeIn">
            {/* Header: User & Tenant Summary */}
            <div className="p-3.5 border-b border-slate-800 bg-slate-950/70">
              <p className="text-xs font-bold text-white flex items-center justify-between">
                <span>{currentUser.name}</span>
                <RoleBadge role={currentRole} />
              </p>
              <p className="text-xs text-slate-400 font-mono truncate mt-0.5">
                {currentUser.email}
              </p>
              
              <div className="mt-2 pt-2 border-t border-slate-800/80 flex items-center justify-between text-xs">
                <span className="text-slate-400 flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5 text-brand-400" />
                  Active Enclave:
                </span>
                <span className="font-semibold text-brand-300 truncate max-w-[130px]" title={currentTenant.name}>
                  {currentTenant.name}
                </span>
              </div>
            </div>

            {/* Core Actions */}
            <div className="p-1.5 space-y-0.5">
              {/* Programs: the programs page (the header's switcher changes the active one) */}
              <button
                type="button"
                onClick={() => {
                  closeMenu();
                  if (typeof window !== 'undefined') {
                    window.location.hash = 'programs';
                  }
                }}
                className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 flex items-center gap-2.5 transition-colors"
              >
                <Layers aria-hidden="true" className="w-4 h-4 text-slate-400" />
                <span>Programs…</span>
              </button>

              {/* Team & Role Permissions (Tenant Owner / Admin) */}
              {canManageTenant && (
                <button
                  type="button"
                  onClick={() => {
                    closeMenu();
                    setIsTeamModalOpen(true);
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-purple-300 hover:text-white hover:bg-purple-950/40 flex items-center gap-2.5 transition-colors"
                >
                  <Users aria-hidden="true" className="w-4 h-4 text-purple-400" />
                  <span>Team & Role Permissions</span>
                </button>
              )}

              {/* Super Admin Console (Pitch Black Cyber Operators) */}
              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    closeMenu();
                    if (typeof window !== 'undefined') {
                      window.location.hash = 'admin';
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-bold text-amber-300 hover:text-amber-200 hover:bg-amber-950/40 flex items-center gap-2.5 transition-colors"
                >
                  <Shield aria-hidden="true" className="w-4 h-4 text-amber-400" />
                  <span>Super Admin Console</span>
                </button>
              )}

              {/* Account Settings */}
              <button
                type="button"
                onClick={() => {
                  closeMenu();
                  setIsAccountModalOpen(true);
                }}
                className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 flex items-center gap-2.5 transition-colors"
              >
                <Settings aria-hidden="true" className="w-4 h-4 text-slate-400" />
                <span>Account Settings</span>
              </button>

              {/* API Keys / Tokens */}
              <button
                type="button"
                onClick={() => {
                  closeMenu();
                  setIsTokensModalOpen(true);
                }}
                className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 flex items-center gap-2.5 transition-colors"
              >
                <Key className="w-4 h-4 text-slate-400" aria-hidden="true" />
                <span>API Keys & Service Tokens</span>
              </button>

              {/* Vulnerability remediation policy and risk decisions (server-backed organizations only) */}
              {currentTenant.serverBacked && (
                <button
                  type="button"
                  onClick={() => {
                    closeMenu();
                    setIsRemediationOpen(true);
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 flex items-center gap-2.5 transition-colors"
                >
                  <ShieldAlert className="w-4 h-4 text-slate-400" aria-hidden="true" />
                  <span>Vulnerability Remediation</span>
                </button>
              )}
            </div>


            {/* Quick RBAC Role Simulation: platform administrators only (it changes what this browser shows, not what the server allows) */}
            {isSuperAdmin && (
            <div className="p-2 border-t border-slate-800 bg-slate-950/40">
              <span id="simulate-role-label" className="text-xs uppercase tracking-wider font-bold text-slate-400 px-1 block">
                Simulate role
              </span>
              <p className="text-[11px] text-slate-400 px-1 mb-1">Changes what this browser shows. The server still uses your real role.</p>
              <div role="group" aria-labelledby="simulate-role-label" className="grid grid-cols-2 gap-1">
                {SIMULATED_ROLES.map(role => (
                  <button
                    type="button"
                    key={role}
                    aria-pressed={currentRole === role}
                    onClick={() => {
                      switchUserRole(role);
                      closeMenu();
                    }}
                    className={`px-2 py-1 rounded-lg text-xs font-bold transition-colors ${
                      currentRole === role
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {ROLE_SHORT_LABELS[role]}
                  </button>
                ))}
              </div>
            </div>
            )}

            {/* Sign Out */}
            <div className="p-1.5 border-t border-slate-800 bg-slate-950/80">
              <button type="button" onClick={() => { closeMenu(); void lockSession('idle'); }} className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 flex items-center gap-2.5 transition-colors"><Lock className="w-4 h-4 text-slate-400" aria-hidden="true" /><span>Lock now</span></button>
              <button
                type="button"
                onClick={async () => {
                  closeMenu();
                  await logout();
                }}
                className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-rose-400 hover:text-rose-300 hover:bg-rose-950/30 flex items-center gap-2.5 transition-colors"
              >
                <LogOut aria-hidden="true" className="w-4 h-4" />
                <span>Sign Out of Enclave</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Account Settings Modal */}
      <AccountSettingsModal
        isOpen={isAccountModalOpen}
        onClose={() => setIsAccountModalOpen(false)}
      />

      {/* API Tokens Modal */}
      <ApiTokensModal
        isOpen={isTokensModalOpen}
        onClose={() => setIsTokensModalOpen(false)}
      />

      {/* Vulnerability Remediation window */}
      {isRemediationOpen && <VmRemediationModal key={currentTenant.id} onClose={() => setIsRemediationOpen(false)} />}
    </>
  );
};
