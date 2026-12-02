"use client";

import type { ReactNode } from "react";
import {
  BuildingIcon,
  ChartIcon,
  GridIcon,
  LogOutIcon,
  MenuIcon,
  RefreshIcon,
  XIcon,
} from "@/components/rent-collection/icons";
import type { SessionMembership, SessionSummary } from "@/lib/api-types";
import { initials, roleLabel } from "@/lib/format";

export type AppView = "overview" | "leases" | "collections";

const NAV_ITEMS: Array<{
  id: AppView;
  label: string;
  icon: typeof GridIcon;
  staffOnly: boolean;
}> = [
  { id: "overview", label: "Overview", icon: GridIcon, staffOnly: false },
  { id: "leases", label: "Leases", icon: BuildingIcon, staffOnly: false },
  { id: "collections", label: "Collections", icon: ChartIcon, staffOnly: true },
];

export function Sidebar({
  session,
  activeMembership,
  activeOrgId,
  onOrgChange,
  view,
  onNavigate,
  attentionCount,
  pendingCount,
  open,
  onClose,
  onLogout,
  loggingOut,
}: {
  session: SessionSummary;
  activeMembership: SessionMembership;
  activeOrgId: string;
  onOrgChange: (orgId: string) => void;
  view: AppView;
  onNavigate: (view: AppView) => void;
  attentionCount: number;
  pendingCount: number;
  open: boolean;
  onClose: () => void;
  onLogout: () => void;
  loggingOut: boolean;
}) {
  const isStaff = activeMembership.role !== "tenant";

  return (
    <>
      {open ? <div className="rc-scrim" onClick={onClose} aria-hidden="true" /> : null}
      <aside className={`rc-sidebar${open ? " is-open" : ""}`}>
        <div className="rc-brand">
          <div className="rc-brand-mark">R</div>
          <div style={{ flex: 1 }}>
            <div className="rc-brand-name">Ezy Collect</div>
            <div className="rc-brand-sub">Rent operations</div>
          </div>
          <button
            type="button"
            className="rc-logout"
            onClick={onClose}
            aria-label="Close navigation"
            style={{ display: open ? "grid" : "none" }}
          >
            <XIcon size={14} />
          </button>
        </div>

        <div className="rc-org">
          <div className="rc-org-label">
            <span>Active portfolio</span>
          </div>
          {session.memberships.length > 1 ? (
            <select
              className="rc-org-select"
              value={activeOrgId}
              onChange={(event) => onOrgChange(event.target.value)}
              aria-label="Active portfolio"
            >
              {session.memberships.map((membership) => (
                <option
                  key={membership.organizationId}
                  value={membership.organizationId}
                >
                  {membership.organizationName}
                </option>
              ))}
            </select>
          ) : (
            <div className="rc-org-name">
              {activeMembership.organizationName}
            </div>
          )}
          <div className="rc-org-role">
            {roleLabel(activeMembership.role)} access
          </div>
        </div>

        <nav className="rc-nav" aria-label="Primary">
          <div className="rc-nav-label">Workspace</div>
          {NAV_ITEMS.filter((item) => isStaff || !item.staffOnly).map((item) => {
            const Icon = item.icon;
            const badge =
              item.id === "overview"
                ? pendingCount
                : item.id === "leases"
                  ? attentionCount
                  : 0;
            return (
              <button
                key={item.id}
                type="button"
                className={`rc-nav-item${view === item.id ? " is-active" : ""}`}
                onClick={() => {
                  onNavigate(item.id);
                  onClose();
                }}
                aria-current={view === item.id ? "page" : undefined}
              >
                <span className="rc-nav-icon">
                  <Icon size={17} />
                </span>
                <span className="rc-nav-text">{item.label}</span>
                {badge > 0 ? <span className="rc-nav-badge">{badge}</span> : null}
              </button>
            );
          })}
        </nav>

        <div className="rc-sidebar-foot">
          <div className="rc-user">
            <div className="rc-avatar">{initials(session.user.name)}</div>
            <div className="rc-user-copy">
              <div className="rc-user-name">{session.user.name}</div>
              <div className="rc-user-meta">
                {session.user.email ?? "Signed in"}
              </div>
            </div>
            <button
              type="button"
              className="rc-logout"
              onClick={onLogout}
              disabled={loggingOut}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOutIcon size={14} />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

export function Topbar({
  eyebrow,
  title,
  onMenu,
  onRefresh,
  refreshing,
  actions,
}: {
  eyebrow: string;
  title: string;
  onMenu: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  actions?: ReactNode;
}) {
  const dateLabel = new Intl.DateTimeFormat("en-MY", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kuala_Lumpur",
  }).format(new Date());

  return (
    <header className="rc-topbar">
      <button
        type="button"
        className="rc-mobile-menu"
        onClick={onMenu}
        aria-label="Open navigation"
      >
        <MenuIcon size={18} />
      </button>
      <div className="rc-topbar-copy">
        <div className="rc-eyebrow">
          <span className="rc-eyebrow-dot" />
          {eyebrow}
        </div>
        <h1 className="rc-page-title">{title}</h1>
      </div>
      <div className="rc-topbar-actions">
        <span className="rc-topbar-date">{dateLabel}</span>
        {actions}
        <button
          type="button"
          className="rc-icon-btn"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Refresh data"
          title="Refresh data"
        >
          <RefreshIcon
            size={16}
            style={refreshing ? { animation: "rc-spin 700ms linear infinite" } : undefined}
          />
        </button>
      </div>
    </header>
  );
}
