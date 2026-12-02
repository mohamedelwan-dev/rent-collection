"use client";

/* eslint-disable react-hooks/set-state-in-effect */

import { useCallback, useEffect, useState } from "react";
import { AuthScreen } from "@/components/rent-collection/auth-screen";
import { CollectionsView } from "@/components/rent-collection/collections-view";
import { CreateLeaseDialog } from "@/components/rent-collection/dialogs";
import { LeaseDetailView } from "@/components/rent-collection/lease-detail-view";
import { LeasesView } from "@/components/rent-collection/leases-view";
import { OverviewView } from "@/components/rent-collection/overview-view";
import {
  Sidebar,
  Topbar,
  type AppView,
} from "@/components/rent-collection/shell";
import {
  Toast,
  type ToastState,
} from "@/components/rent-collection/ui";
import type {
  CollectionsReport,
  LeaseDetail,
  LeaseSummary,
  SessionSummary,
} from "@/lib/api-types";
import {
  ApiRequestError,
  apiRequest,
  errorMessage,
  type AuthorizedRequest,
} from "@/lib/client-api";
import { currentMonth } from "@/lib/format";
import { getBrowserSupabase } from "@/lib/supabase/browser";

type AuthStatus = "booting" | "signedOut" | "active";

function BootScreen({
  error,
  onRetry,
  onSignOut,
}: {
  error?: string | null;
  onRetry?: () => void;
  onSignOut?: () => void;
}) {
  return (
    <div className="rc-boot">
      {error ? (
        <div className="rc-no-access">
          <div className="rc-empty-icon" style={{ margin: "0 auto" }}>
            <span style={{ fontWeight: 700 }}>!</span>
          </div>
          <h1 className="rc-empty-title" style={{ fontSize: 18 }}>
            Could not load the workspace
          </h1>
          <p className="rc-empty-copy" style={{ margin: "7px auto 0" }}>
            {error}
          </p>
          <div
            className="rc-actions"
            style={{ justifyContent: "center", marginTop: 18 }}
          >
            <button
              type="button"
              className="rc-btn rc-btn-primary"
              onClick={onRetry}
            >
              Try again
            </button>
            <button
              type="button"
              className="rc-btn rc-btn-secondary"
              onClick={onSignOut}
            >
              Sign out
            </button>
          </div>
        </div>
      ) : (
        <div className="rc-boot-inner">
          <div className="rc-boot-mark">R</div>
          <div className="rc-spinner" />
          <div className="rc-boot-copy">Loading workspace</div>
        </div>
      )}
    </div>
  );
}

export function RentCollectionApp() {
  const [authStatus, setAuthStatus] = useState<AuthStatus>("booting");
  const [token, setToken] = useState<string | null>(null);
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionRetry, setSessionRetry] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);

  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [view, setView] = useState<AppView>("overview");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectedLeaseId, setSelectedLeaseId] = useState<string | null>(null);

  const [leases, setLeases] = useState<LeaseSummary[]>([]);
  const [leasesLoading, setLeasesLoading] = useState(false);
  const [leasesError, setLeasesError] = useState<string | null>(null);
  const [detail, setDetail] = useState<LeaseDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const initialMonth = currentMonth();
  const [range, setRange] = useState({
    from: `${initialMonth.slice(0, 4)}-01`,
    to: initialMonth,
  });
  const [report, setReport] = useState<CollectionsReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  const [refreshSeq, setRefreshSeq] = useState(0);
  const [newLeaseOpen, setNewLeaseOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const notify = useCallback((next: Omit<ToastState, "id">) => {
    setToast({ ...next, id: Date.now() + Math.random() });
  }, []);

  const request: AuthorizedRequest = useCallback(
    async <T,>(
      path: string,
      options?: { method?: "GET" | "POST"; body?: unknown },
    ): Promise<T> => {
      const supabase = getBrowserSupabase();
      const current = await supabase.auth.getSession();
      if (!current.data.session) {
        throw new Error("Your session has expired. Sign in again.");
      }

      const accessToken = current.data.session.access_token;
      try {
        return await apiRequest<T>(path, {
          ...options,
          token: accessToken,
        });
      } catch (caught) {
        if (caught instanceof ApiRequestError && caught.status === 401) {
          const refreshed = await supabase.auth.refreshSession();
          if (refreshed.error || !refreshed.data.session) {
            throw new Error("Your session has expired. Sign in again.");
          }
          return apiRequest<T>(path, {
            ...options,
            token: refreshed.data.session.access_token,
          });
        }
        throw caught;
      }
    },
    [],
  );

  useEffect(() => {
    let active = true;
    let supabase;

    try {
      supabase = getBrowserSupabase();
    } catch (caught) {
      setSessionError(errorMessage(caught));
      setAuthStatus("signedOut");
      return;
    }

    const listener = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) {
        return;
      }
      if (nextSession) {
        setToken(nextSession.access_token);
      } else {
        setToken(null);
        setSession(null);
        setAuthStatus("signedOut");
      }
    });

    supabase.auth
      .getSession()
      .then((result) => {
        if (!active) {
          return;
        }
        if (result.error) {
          setSessionError(result.error.message);
          setAuthStatus("signedOut");
          return;
        }
        if (result.data.session) {
          setToken(result.data.session.access_token);
        } else {
          setAuthStatus("signedOut");
        }
      })
      .catch((caught) => {
        if (active) {
          setSessionError(errorMessage(caught));
          setAuthStatus("signedOut");
        }
      });

    return () => {
      active = false;
      listener.data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!token) {
      return;
    }

    let active = true;
    setSessionError(null);

    request<SessionSummary>("/api/me")
      .then((summary) => {
        if (!active) {
          return;
        }
        setSession(summary);
        setAuthStatus("active");
      })
      .catch((caught) => {
        if (!active) {
          return;
        }
        if (caught instanceof ApiRequestError && caught.status === 401) {
          void getBrowserSupabase().auth.signOut();
          return;
        }
        setSessionError(errorMessage(caught));
      });

    return () => {
      active = false;
    };
  }, [token, request, sessionRetry]);

  useEffect(() => {
    if (!session) {
      return;
    }
    const stillValid = session.memberships.some(
      (membership) => membership.organizationId === activeOrgId,
    );
    if (!stillValid) {
      const preferred =
        session.memberships.find(
          (membership) => membership.role !== "tenant",
        ) ?? session.memberships[0];
      setActiveOrgId(preferred?.organizationId ?? null);
    }
  }, [session, activeOrgId]);

  const activeMembership =
    session?.memberships.find(
      (membership) => membership.organizationId === activeOrgId,
    ) ??
    session?.memberships.find((membership) => membership.role !== "tenant") ??
    session?.memberships[0] ??
    null;

  const effectiveOrgId = activeMembership?.organizationId ?? null;
  const isStaff = activeMembership?.role !== "tenant";

  useEffect(() => {
    if (!token || !effectiveOrgId) {
      return;
    }

    let active = true;
    setLeasesLoading(true);
    setLeasesError(null);

    request<LeaseSummary[]>(
      `/api/leases?organizationId=${encodeURIComponent(effectiveOrgId)}`,
    )
      .then((data) => {
        if (active) {
          setLeases(data);
        }
      })
      .catch((caught) => {
        if (!active) {
          return;
        }
        if (caught instanceof ApiRequestError && caught.status === 401) {
          void getBrowserSupabase().auth.signOut();
          return;
        }
        setLeasesError(errorMessage(caught));
      })
      .finally(() => {
        if (active) {
          setLeasesLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [token, effectiveOrgId, request, refreshSeq]);

  useEffect(() => {
    if (!token || !effectiveOrgId || !isStaff) {
      setReport(null);
      setReportLoading(false);
      setReportError(null);
      return;
    }

    let active = true;
    setReportLoading(true);
    setReportError(null);

    request<CollectionsReport>(
      `/api/reports/collections?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}&organizationId=${encodeURIComponent(effectiveOrgId)}`,
    )
      .then((data) => {
        if (active) {
          setReport(data);
        }
      })
      .catch((caught) => {
        if (!active) {
          return;
        }
        if (caught instanceof ApiRequestError && caught.status === 401) {
          void getBrowserSupabase().auth.signOut();
          return;
        }
        setReportError(errorMessage(caught));
      })
      .finally(() => {
        if (active) {
          setReportLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [token, effectiveOrgId, isStaff, range.from, range.to, request, refreshSeq]);

  useEffect(() => {
    if (!token || !selectedLeaseId) {
      return;
    }

    let active = true;
    setDetailLoading(true);

    request<LeaseDetail>(`/api/leases/${selectedLeaseId}`)
      .then((data) => {
        if (active) {
          setDetail(data);
        }
      })
      .catch((caught) => {
        if (!active) {
          return;
        }
        if (caught instanceof ApiRequestError && caught.status === 401) {
          void getBrowserSupabase().auth.signOut();
          return;
        }
        setDetail(null);
        notify({
          type: "error",
          title: "Could not load lease",
          message: errorMessage(caught),
        });
      })
      .finally(() => {
        if (active) {
          setDetailLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [token, selectedLeaseId, request, refreshSeq, notify]);

  function refreshAll() {
    setRefreshSeq((value) => value + 1);
  }

  function openLease(leaseId: string) {
    setView("leases");
    setSelectedLeaseId(leaseId);
    setDetail(null);
    setSidebarOpen(false);
  }

  function navigate(next: AppView) {
    setView(next);
    if (next !== "leases") {
      setSelectedLeaseId(null);
      setDetail(null);
    }
  }

  function changeOrg(orgId: string) {
    const membership = session?.memberships.find(
      (entry) => entry.organizationId === orgId,
    );
    setActiveOrgId(orgId);
    setSelectedLeaseId(null);
    setDetail(null);
    setLeases([]);
    setReport(null);
    if (membership?.role === "tenant" && view === "collections") {
      setView("overview");
    }
  }

  async function handleSignOut() {
    setLoggingOut(true);
    try {
      await getBrowserSupabase().auth.signOut();
    } finally {
      setLoggingOut(false);
      setToken(null);
      setSession(null);
      setActiveOrgId(null);
      setLeases([]);
      setReport(null);
      setDetail(null);
      setSelectedLeaseId(null);
      setView("overview");
      setAuthStatus("signedOut");
    }
  }

  function handleAuthenticated() {
    void getBrowserSupabase()
      .auth.getSession()
      .then((result) => {
        if (result.data.session) {
          setAuthStatus("booting");
          setToken(result.data.session.access_token);
        }
      });
  }

  function retrySession() {
    setSessionError(null);
    setSessionRetry((value) => value + 1);
  }

  if (authStatus === "booting") {
    return (
      <BootScreen
        error={sessionError}
        onRetry={retrySession}
        onSignOut={handleSignOut}
      />
    );
  }

  if (!token) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  if (sessionError || !session) {
    return (
      <BootScreen
        error={sessionError ?? "Loading your workspace…"}
        onRetry={retrySession}
        onSignOut={handleSignOut}
      />
    );
  }

  if (!activeMembership) {
    return (
      <div className="rc-boot">
        <div className="rc-no-access">
          <div className="rc-brand-mark" style={{ margin: "0 auto" }}>
            R
          </div>
          <h1 className="rc-empty-title" style={{ fontSize: 18 }}>
            No portfolio access
          </h1>
          <p className="rc-empty-copy" style={{ margin: "7px auto 0" }}>
            {session.user.email ?? "This account"} is signed in but is not a
            member of any organization. Ask a manager to invite you.
          </p>
          <button
            type="button"
            className="rc-btn rc-btn-primary"
            style={{ marginTop: 18 }}
            onClick={handleSignOut}
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const pendingCount = leases.reduce(
    (sum, lease) => sum + lease.totals.pendingPaymentCount,
    0,
  );
  const attentionCount = leases.filter(
    (lease) =>
      lease.totals.overdueCount > 0 || lease.totals.pendingPaymentCount > 0,
  ).length;

  const topbarTitle =
    view === "overview"
      ? activeMembership.role === "tenant"
        ? "Account overview"
        : "Portfolio overview"
      : view === "leases"
        ? selectedLeaseId
          ? "Lease detail"
          : activeMembership.role === "tenant"
            ? "My lease"
            : "Leases"
        : "Collections";

  const topbarEyebrow = `${activeMembership.organizationName} / ${view === "overview" ? "Overview" : view === "leases" ? "Leases" : "Collections"}`;
  const refreshing = leasesLoading || reportLoading || detailLoading;

  return (
    <div className="rc-shell">
      <Sidebar
        session={session}
        activeMembership={activeMembership}
        activeOrgId={effectiveOrgId ?? ""}
        onOrgChange={changeOrg}
        view={view}
        onNavigate={navigate}
        attentionCount={attentionCount}
        pendingCount={pendingCount}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onLogout={handleSignOut}
        loggingOut={loggingOut}
      />

      <div className="rc-main">
        <Topbar
          eyebrow={topbarEyebrow}
          title={topbarTitle}
          onMenu={() => setSidebarOpen(true)}
          onRefresh={refreshAll}
          refreshing={refreshing}
        />

        <main className="rc-content">
          {leasesError ? (
            <div className="rc-form-error" style={{ marginBottom: 13 }}>
              {leasesError}
            </div>
          ) : null}
          {reportError && view !== "collections" ? (
            <div className="rc-form-error" style={{ marginBottom: 13 }}>
              {reportError}
            </div>
          ) : null}

          {view === "overview" ? (
            <OverviewView
              session={session}
              membership={activeMembership}
              leases={leases}
              report={report}
              loading={leasesLoading}
              onOpenLease={openLease}
              onViewCollections={() => navigate("collections")}
              onViewLeases={() => navigate("leases")}
            />
          ) : null}

          {view === "leases" && !selectedLeaseId ? (
            <LeasesView
              leases={leases}
              loading={leasesLoading}
              role={activeMembership.role}
              onOpenLease={openLease}
              onNewLease={() => setNewLeaseOpen(true)}
            />
          ) : null}

          {view === "leases" && selectedLeaseId ? (
            <LeaseDetailView
              detail={detail}
              loading={detailLoading}
              role={activeMembership.role}
              request={request}
              notify={notify}
              onBack={() => {
                setSelectedLeaseId(null);
                setDetail(null);
              }}
              onChanged={refreshAll}
            />
          ) : null}

          {view === "collections" && isStaff ? (
            <CollectionsView
              report={report}
              loading={reportLoading}
              error={reportError}
              from={range.from}
              to={range.to}
              orgName={activeMembership.organizationName}
              orgSlug={activeMembership.organizationSlug}
              onRangeChange={(from, to) => setRange({ from, to })}
              notify={notify}
            />
          ) : null}
        </main>
      </div>

      {activeMembership.role === "manager" ? (
        <CreateLeaseDialog
          open={newLeaseOpen}
          organizationId={activeMembership.organizationId}
          request={request}
          notify={notify}
          onClose={() => setNewLeaseOpen(false)}
          onCreated={(leaseId) => {
            setView("leases");
            setSelectedLeaseId(leaseId);
            setDetail(null);
            refreshAll();
          }}
        />
      ) : null}

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
