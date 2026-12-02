"use client";

import {
  AlertIcon,
  ArrowUpRightIcon,
  BuildingIcon,
  CalendarIcon,
  CheckIcon,
  ChevronRightIcon,
  ClockIcon,
  WalletIcon,
} from "@/components/rent-collection/icons";
import { EmptyState, LoadingPanel } from "@/components/rent-collection/ui";
import type {
  CollectionsReport,
  LeaseSummary,
  SessionMembership,
  SessionSummary,
} from "@/lib/api-types";
import {
  formatCompactMoney,
  formatIsoDate,
  formatMoney,
  formatMonth,
  initials,
} from "@/lib/format";

function rangeLabel(report: CollectionsReport | null): string {
  if (!report) {
    return "—";
  }
  return `${formatMonth(report.from)} – ${formatMonth(report.to)}`;
}

export function OverviewView({
  session,
  membership,
  leases,
  report,
  loading,
  onOpenLease,
  onViewCollections,
  onViewLeases,
}: {
  session: SessionSummary;
  membership: SessionMembership;
  leases: LeaseSummary[];
  report: CollectionsReport | null;
  loading: boolean;
  onOpenLease: (leaseId: string) => void;
  onViewCollections: () => void;
  onViewLeases: () => void;
}) {
  const isTenant = membership.role === "tenant";
  const activeLeases = leases.filter((lease) => lease.status === "active");
  const outstandingSen = leases.reduce(
    (sum, lease) => sum + lease.totals.outstandingSen,
    0,
  );
  const paidSen = leases.reduce((sum, lease) => sum + lease.totals.paidSen, 0);
  const overdueCount = leases.reduce(
    (sum, lease) => sum + lease.totals.overdueCount,
    0,
  );
  const pendingCount = leases.reduce(
    (sum, lease) => sum + lease.totals.pendingPaymentCount,
    0,
  );
  const tenants = new Set(leases.map((lease) => lease.tenant.id)).size;
  const nextLease = [...leases]
    .filter((lease) => lease.nextDueDate !== null)
    .sort((a, b) =>
      (a.nextDueDate ?? "").localeCompare(b.nextDueDate ?? ""),
    )[0];

  const attention = leases
    .filter(
      (lease) =>
        lease.totals.overdueCount > 0 ||
        lease.totals.pendingPaymentCount > 0,
    )
    .sort((a, b) => {
      if (b.totals.overdueCount !== a.totals.overdueCount) {
        return b.totals.overdueCount - a.totals.overdueCount;
      }
      return b.totals.outstandingSen - a.totals.outstandingSen;
    })
    .slice(0, 5);

  const chartMonths = report?.months.slice(-8) ?? [];
  const chartMax = Math.max(...chartMonths.map((month) => month.totalSen), 1);

  return (
    <section className="rc-view">
      <div className="rc-section-head">
        <div>
          <h2 className="rc-section-title">
            {isTenant
              ? `Your account, ${session.user.name.split(" ")[0]}`
              : `${membership.organizationName} at a glance`}
          </h2>
          <p className="rc-section-copy">
            {isTenant
              ? "Your lease, payments, and what is coming up next."
              : "Live position across leases, invoices, and recorded payments."}
          </p>
        </div>
        <div className="rc-actions">
          {isTenant ? (
            <button
              type="button"
              className="rc-btn rc-btn-secondary"
              onClick={onViewLeases}
            >
              Open my lease
              <ArrowUpRightIcon size={14} />
            </button>
          ) : (
            <button
              type="button"
              className="rc-btn rc-btn-secondary"
              onClick={onViewCollections}
            >
              Collections report
              <ArrowUpRightIcon size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="rc-kpi-grid">
        <article className="rc-kpi rc-kpi-dark">
          <div className="rc-kpi-top">
            <span className="rc-kpi-label">
              {isTenant ? "Balance due" : "Outstanding"}
            </span>
            <span className="rc-kpi-icon">
              <AlertIcon size={15} />
            </span>
          </div>
          <div className="rc-kpi-value">{formatMoney(outstandingSen)}</div>
          <div className="rc-kpi-note">
            {overdueCount > 0 ? (
              <>
                <strong>{overdueCount} overdue</strong> invoice
                {overdueCount === 1 ? "" : "s"} need attention
              </>
            ) : (
              <>No overdue invoices</>
            )}
          </div>
          <div className="rc-kpi-mark">
            <WalletIcon size={92} />
          </div>
        </article>

        <article className="rc-kpi">
          <div className="rc-kpi-top">
            <span className="rc-kpi-label">
              {isTenant ? "Paid to date" : "Collected"}
            </span>
            <span className="rc-kpi-icon">
              <WalletIcon size={15} />
            </span>
          </div>
          <div className="rc-kpi-value">
            {isTenant ? formatMoney(paidSen) : formatMoney(report?.totalSen ?? 0)}
          </div>
          <div className="rc-kpi-note">
            {isTenant ? (
              <>Across {leases.length} lease{leases.length === 1 ? "" : "s"}</>
            ) : (
              <>
                <strong>{report?.paymentCount ?? 0} approved</strong> payments ·{" "}
                {rangeLabel(report)}
              </>
            )}
          </div>
          <div className="rc-kpi-mark">
            <CheckIcon size={92} />
          </div>
        </article>

        <article className="rc-kpi">
          <div className="rc-kpi-top">
            <span className="rc-kpi-label">
              {isTenant ? "Next payment" : "Active leases"}
            </span>
            <span className="rc-kpi-icon">
              {isTenant ? <CalendarIcon size={15} /> : <BuildingIcon size={15} />}
            </span>
          </div>
          <div className="rc-kpi-value" style={{ fontSize: isTenant ? 22 : undefined }}>
            {isTenant
              ? nextLease?.nextDueDate
                ? formatIsoDate(nextLease.nextDueDate)
                : "Settled"
              : activeLeases.length}
          </div>
          <div className="rc-kpi-note">
            {isTenant ? (
              nextLease ? (
                <>
                  <strong>{formatMoney(nextLease.nextDueSen)}</strong> due to{" "}
                  {nextLease.unit.label}
                </>
              ) : (
                <>Nothing outstanding on your lease</>
              )
            ) : (
              <>
                Across <strong>{tenants}</strong> resident
                {tenants === 1 ? "" : "s"} in this portfolio
              </>
            )}
          </div>
          <div className="rc-kpi-mark">
            <BuildingIcon size={92} />
          </div>
        </article>

        <article className="rc-kpi">
          <div className="rc-kpi-top">
            <span className="rc-kpi-label">
              {isTenant ? "Pending review" : "Awaiting approval"}
            </span>
            <span className="rc-kpi-icon">
              <ClockIcon size={15} />
            </span>
          </div>
          <div className="rc-kpi-value">{pendingCount}</div>
          <div className="rc-kpi-note">
            {isTenant ? (
              pendingCount > 0 ? (
                <>
                  <strong>Submitted</strong> · manager review in progress
                </>
              ) : (
                <>No payments waiting for review</>
              )
            ) : (
              <>
                payment{pendingCount === 1 ? "" : "s"} waiting for manager action
              </>
            )}
          </div>
          <div className="rc-kpi-mark">
            <ClockIcon size={92} />
          </div>
        </article>
      </div>

      {isTenant ? (
        <div className="rc-overview-grid">
          <section className="rc-panel">
            <div className="rc-panel-head">
              <div>
                <h3 className="rc-panel-title">Your lease</h3>
                <p className="rc-panel-sub">
                  Terms and current standing for your tenancy.
                </p>
              </div>
              <button
                type="button"
                className="rc-panel-link"
                onClick={() => leases[0] && onOpenLease(leases[0].id)}
                disabled={!leases[0]}
              >
                Open lease
                <ChevronRightIcon size={13} />
              </button>
            </div>
            <div className="rc-panel-body">
              {loading ? (
                <LoadingPanel rows={3} />
              ) : leases[0] ? (
                <div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      paddingBottom: 14,
                    }}
                  >
                    <div className="rc-avatar">
                      {initials(leases[0].tenant.fullName)}
                    </div>
                    <div>
                      <div className="rc-cell-main">
                        Unit {leases[0].unit.label}
                      </div>
                      <div className="rc-cell-sub">
                        {leases[0].unit.address ?? leases[0].organizationName}
                      </div>
                    </div>
                  </div>
                  <div className="rc-detail-facts">
                    <div className="rc-fact">
                      <div className="rc-fact-label">Monthly rent</div>
                      <div className="rc-fact-value">
                        {formatMoney(leases[0].monthlyRentSen)}
                      </div>
                    </div>
                    <div className="rc-fact">
                      <div className="rc-fact-label">Lease term</div>
                      <div className="rc-fact-value is-text">
                        {formatIsoDate(leases[0].startDate)} –{" "}
                        {formatIsoDate(leases[0].endDate)}
                      </div>
                    </div>
                    <div className="rc-fact">
                      <div className="rc-fact-label">Invoices</div>
                      <div className="rc-fact-value">
                        {leases[0].totals.invoiceCount}
                      </div>
                    </div>
                    <div className="rc-fact">
                      <div className="rc-fact-label">Outstanding</div>
                      <div className="rc-fact-value">
                        {formatMoney(leases[0].totals.outstandingSen)}
                      </div>
                    </div>
                  </div>
                  <div className="rc-progress" aria-hidden="true">
                    <span
                      style={{
                        width: `${
                          leases[0].totals.billedSen === 0
                            ? 0
                            : Math.min(
                                100,
                                Math.round(
                                  (leases[0].totals.paidSen /
                                    leases[0].totals.billedSen) *
                                    100,
                                ),
                              )
                        }%`,
                      }}
                    />
                  </div>
                  <div className="rc-inline-note" style={{ marginTop: 9 }}>
                    <CheckIcon size={12} />
                    {formatMoney(leases[0].totals.paidSen)} paid of{" "}
                    {formatMoney(leases[0].totals.billedSen)} billed
                  </div>
                </div>
              ) : (
                <EmptyState
                  icon={<BuildingIcon size={20} />}
                  title="No lease linked"
                  copy="Your account is active, but no lease is currently linked to it."
                />
              )}
            </div>
          </section>

          <section className="rc-panel">
            <div className="rc-panel-head">
              <div>
                <h3 className="rc-panel-title">Submitting a payment</h3>
                <p className="rc-panel-sub">How your payment is recorded.</p>
              </div>
            </div>
            <div className="rc-panel-body">
              <div className="rc-auth-bullets" style={{ marginTop: 0 }}>
                <div className="rc-auth-bullet" style={{ color: "var(--ink-soft)" }}>
                  <span className="rc-auth-bullet-icon">
                    <WalletIcon size={12} />
                  </span>
                  Pay by bank transfer to the account shown on your invoice.
                </div>
                <div className="rc-auth-bullet" style={{ color: "var(--ink-soft)" }}>
                  <span className="rc-auth-bullet-icon">
                    <CheckIcon size={12} />
                  </span>
                  Upload the transfer slip when you submit the payment.
                </div>
                <div className="rc-auth-bullet" style={{ color: "var(--ink-soft)" }}>
                  <span className="rc-auth-bullet-icon">
                    <ClockIcon size={12} />
                  </span>
                  Your property manager reviews and approves the payment.
                </div>
              </div>
              <button
                type="button"
                className="rc-btn rc-btn-primary rc-btn-block"
                style={{ marginTop: 18 }}
                onClick={onViewLeases}
              >
                Go to my lease
              </button>
            </div>
          </section>
        </div>
      ) : (
        <div className="rc-overview-grid">
          <section className="rc-panel">
            <div className="rc-panel-head">
              <div>
                <h3 className="rc-panel-title">Needs attention</h3>
                <p className="rc-panel-sub">
                  Overdue balances and payments waiting on approval.
                </p>
              </div>
              <button
                type="button"
                className="rc-panel-link"
                onClick={onViewLeases}
              >
                All leases
                <ChevronRightIcon size={13} />
              </button>
            </div>
            <div className="rc-panel-body">
              {loading ? (
                <LoadingPanel rows={4} />
              ) : attention.length === 0 ? (
                <EmptyState
                  icon={<CheckIcon size={20} />}
                  title="Books are clear"
                  copy="No overdue invoices or pending payments in this portfolio."
                />
              ) : (
                <div className="rc-attention-list">
                  {attention.map((lease) => (
                    <button
                      key={lease.id}
                      type="button"
                      className="rc-attention-item"
                      onClick={() => onOpenLease(lease.id)}
                    >
                      <div className="rc-avatar rc-avatar-sm">
                        {initials(lease.tenant.fullName)}
                      </div>
                      <div className="rc-attention-main">
                        <div className="rc-attention-name">
                          Unit {lease.unit.label}
                          <span className="rc-cell-sub" style={{ margin: 0 }}>
                            {lease.tenant.fullName}
                          </span>
                        </div>
                        <div className="rc-attention-sub">
                          {lease.nextDueDate
                            ? `Next due ${formatIsoDate(lease.nextDueDate)}`
                            : "No amount due"}
                          {lease.totals.pendingPaymentCount > 0
                            ? ` · ${lease.totals.pendingPaymentCount} pending`
                            : ""}
                        </div>
                      </div>
                      <div className="rc-attention-side">
                        <div className="rc-attention-amount">
                          {formatMoney(lease.totals.outstandingSen)}
                        </div>
                        <div className="rc-attention-flags">
                          {lease.totals.overdueCount > 0 ? (
                            <span className="rc-flag">
                              {lease.totals.overdueCount} overdue
                            </span>
                          ) : null}
                          {lease.totals.pendingPaymentCount > 0 ? (
                            <span className="rc-flag is-pending">
                              {lease.totals.pendingPaymentCount} pending
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <ChevronRightIcon size={15} style={{ color: "var(--muted-2)" }} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="rc-panel">
            <div className="rc-panel-head">
              <div>
                <h3 className="rc-panel-title">Collections</h3>
                <p className="rc-panel-sub">
                  Approved payments · {rangeLabel(report)}
                </p>
              </div>
              <button
                type="button"
                className="rc-panel-link"
                onClick={onViewCollections}
              >
                Report
                <ChevronRightIcon size={13} />
              </button>
            </div>
            <div className="rc-panel-body">
              {loading && !report ? (
                <LoadingPanel rows={2} />
              ) : !report || report.paymentCount === 0 ? (
                <EmptyState
                  icon={<WalletIcon size={20} />}
                  title="No collections yet"
                  copy="Approved payments in the selected period will appear here."
                />
              ) : (
                <>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "baseline",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <div className="rc-kpi-value" style={{ marginTop: 0 }}>
                      {formatCompactMoney(report.totalSen)}
                    </div>
                    <span className="rc-cell-sub">
                      {report.paymentCount} payment
                      {report.paymentCount === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="rc-chart">
                    {chartMonths.map((month) => {
                      const height =
                        month.totalSen === 0
                          ? 0
                          : Math.max(
                              4,
                              Math.round((month.totalSen / chartMax) * 100),
                            );
                      const isCurrent = month === report.months.at(-1);
                      return (
                        <div
                          key={month.month}
                          className={`rc-bar-col${isCurrent ? " is-current" : ""}`}
                          title={`${formatMonth(month.month)}: ${formatMoney(month.totalSen)}`}
                        >
                          <div className="rc-bar-value">
                            {month.totalSen > 0
                              ? formatCompactMoney(month.totalSen).replace("RM ", "")
                              : "0"}
                          </div>
                          <div className="rc-bar-track">
                            <div
                              className="rc-bar"
                              style={{ height: `${height}%` }}
                            />
                          </div>
                          <div className="rc-bar-label">
                            {formatMonth(month.month).slice(0, 3)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
