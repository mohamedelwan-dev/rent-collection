"use client";

import { useState } from "react";
import {
  ArrowLeftIcon,
  CardIcon,
  CheckIcon,
  ExternalIcon,
  FileIcon,
  MailIcon,
  PhoneIcon,
  PlusIcon,
} from "@/components/rent-collection/icons";
import {
  GatewayBillDialog,
  PaymentActionDialog,
  RecordPaymentDialog,
} from "@/components/rent-collection/dialogs";
import {
  EmptyState,
  LoadingPanel,
  StatusBadge,
  type ToastState,
} from "@/components/rent-collection/ui";
import type { LeaseDetail, LeaseInvoice, LeasePayment, Role } from "@/lib/api-types";
import { errorMessage, type AuthorizedRequest } from "@/lib/client-api";
import {
  currentIsoDate,
  formatDateTime,
  formatIsoDate,
  formatMoney,
  formatMonth,
  initials,
} from "@/lib/format";
import { getBrowserSupabase } from "@/lib/supabase/browser";

type Notify = (toast: Omit<ToastState, "id">) => void;

function invoiceLabel(invoice: LeaseInvoice): string {
  if (invoice.kind === "deposit") {
    return "Security deposit";
  }
  return `Rent · ${formatMonth(invoice.periodStart)}`;
}

export function LeaseDetailView({
  detail,
  loading,
  role,
  request,
  notify,
  onBack,
  onChanged,
}: {
  detail: LeaseDetail | null;
  loading: boolean;
  role: Role;
  request: AuthorizedRequest;
  notify: Notify;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [action, setAction] = useState<{
    name: "approve" | "reject" | "void";
    payment: LeasePayment;
  } | null>(null);
  const [billInvoice, setBillInvoice] = useState<LeaseInvoice | null>(null);
  const [slipLoading, setSlipLoading] = useState<string | null>(null);

  async function openSlip(path: string) {
    const popup = window.open("", "_blank");
    setSlipLoading(path);
    try {
      const supabase = getBrowserSupabase();
      const result = await supabase.storage
        .from("payment-slips")
        .createSignedUrl(path, 90);
      if (result.error || !result.data?.signedUrl) {
        throw new Error(result.error?.message ?? "Could not create a slip link.");
      }
      if (popup) {
        popup.location.href = result.data.signedUrl;
      } else {
        window.open(result.data.signedUrl, "_blank", "noopener,noreferrer");
      }
    } catch (caught) {
      popup?.close();
      notify({
        type: "error",
        title: "Unable to open slip",
        message: errorMessage(caught),
      });
    } finally {
      setSlipLoading(null);
    }
  }

  if (loading && !detail) {
    return (
      <section className="rc-view">
        <button type="button" className="rc-back" onClick={onBack}>
          <ArrowLeftIcon size={14} />
          Back to leases
        </button>
        <LoadingPanel rows={5} />
      </section>
    );
  }

  if (!detail) {
    return (
      <section className="rc-view">
        <button type="button" className="rc-back" onClick={onBack}>
          <ArrowLeftIcon size={14} />
          Back to leases
        </button>
        <div className="rc-panel">
          <EmptyState
            icon={<FileIcon size={21} />}
            title="Lease unavailable"
            copy="This lease could not be loaded. It may no longer be available to your account."
          />
        </div>
      </section>
    );
  }

  const { lease, invoices, payments } = detail;
  const billedSen = invoices
    .filter((invoice) => invoice.voidedAt === null)
    .reduce((sum, invoice) => sum + invoice.amountSen, 0);
  const paidSen = invoices
    .filter((invoice) => invoice.voidedAt === null)
    .reduce((sum, invoice) => sum + invoice.paidSen, 0);
  const outstandingSen = invoices.reduce(
    (sum, invoice) => sum + Math.max(invoice.outstandingSen, 0),
    0,
  );
  const overdue = invoices.filter((invoice) => invoice.status === "overdue");
  const pendingPayments = payments.filter((payment) => payment.status === "pending");
  const paidPercent =
    billedSen === 0 ? 0 : Math.min(100, Math.round((paidSen / billedSen) * 100));
  const isStaff = role === "manager" || role === "staff";
  const today = currentIsoDate();

  return (
    <section className="rc-view">
      <div className="rc-detail-head">
        <div>
          <button type="button" className="rc-back" onClick={onBack}>
            <ArrowLeftIcon size={14} />
            Back to leases
          </button>
          <div className="rc-detail-title-row">
            <h2 className="rc-detail-title">Unit {lease.unit.label}</h2>
            <StatusBadge status={lease.status} />
            {overdue.length > 0 ? <StatusBadge status="overdue" /> : null}
          </div>
          <div className="rc-detail-meta">
            <span>{lease.tenant.fullName}</span>
            <span>·</span>
            <span>{lease.unit.address ?? lease.tenant.email}</span>
          </div>
        </div>
        <div className="rc-detail-head-actions">
          <button
            type="button"
            className="rc-btn rc-btn-primary"
            onClick={() => setPaymentOpen(true)}
            disabled={outstandingSen === 0}
          >
            <PlusIcon size={15} />
            {role === "tenant" ? "Submit payment" : "Record payment"}
          </button>
        </div>
      </div>

      <div className="rc-detail-facts">
        <div className="rc-fact">
          <div className="rc-fact-label">Monthly rent</div>
          <div className="rc-fact-value">{formatMoney(lease.monthlyRentSen)}</div>
        </div>
        <div className="rc-fact">
          <div className="rc-fact-label">Outstanding</div>
          <div className="rc-fact-value">{formatMoney(outstandingSen)}</div>
        </div>
        <div className="rc-fact">
          <div className="rc-fact-label">Collected</div>
          <div className="rc-fact-value">
            {formatMoney(paidSen)}
            <span
              style={{
                marginLeft: 6,
                color: "var(--muted)",
                fontFamily: "var(--font-geist-sans)",
                fontSize: 10,
                letterSpacing: 0,
              }}
            >
              {paidPercent}%
            </span>
          </div>
        </div>
        <div className="rc-fact">
          <div className="rc-fact-label">Lease term</div>
          <div className="rc-fact-value is-text">
            {formatIsoDate(lease.startDate)} – {formatIsoDate(lease.endDate)}
          </div>
        </div>
      </div>

      <div className="rc-detail-grid">
        <section className="rc-panel">
          <div className="rc-panel-head">
            <div>
              <h3 className="rc-panel-title">Invoice schedule</h3>
              <p className="rc-panel-sub">
                {invoices.length} invoices · {overdue.length} overdue
              </p>
            </div>
            <span className="rc-inline-note">
              <CheckIcon size={12} />
              {formatMoney(paidSen)} paid
            </span>
          </div>
          <div className="rc-panel-body" style={{ paddingLeft: 0, paddingRight: 0 }}>
            <div className="rc-table-wrap" style={{ border: 0, borderRadius: 0, boxShadow: "none" }}>
              <table className="rc-table" style={{ minWidth: 650 }}>
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Due date</th>
                    <th>Amount</th>
                    <th>Paid</th>
                    <th>Outstanding</th>
                    <th>Status</th>
                    {isStaff ? <th aria-label="Actions" /> : null}
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice) => {
                    const canBill =
                      isStaff &&
                      invoice.voidedAt === null &&
                      invoice.outstandingSen > 0 &&
                      invoice.dueDate <= today;
                    return (
                      <tr key={invoice.id}>
                        <td>
                          <span className="rc-cell-main">
                            {invoiceLabel(invoice)}
                          </span>
                          <span className="rc-cell-sub">
                            {formatIsoDate(invoice.periodStart)} –{" "}
                            {formatIsoDate(invoice.periodEnd)}
                          </span>
                        </td>
                        <td>{formatIsoDate(invoice.dueDate)}</td>
                        <td>
                          <span className="rc-cell-money">
                            {formatMoney(invoice.amountSen)}
                          </span>
                        </td>
                        <td>
                          <span className="rc-cell-money is-muted">
                            {formatMoney(invoice.paidSen)}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`rc-cell-money${
                              invoice.outstandingSen === 0 ? " is-muted" : ""
                            }`}
                          >
                            {formatMoney(invoice.outstandingSen)}
                          </span>
                        </td>
                        <td>
                          <StatusBadge status={invoice.status} />
                        </td>
                        {isStaff ? (
                          <td>
                            {canBill ? (
                              <button
                                type="button"
                                className="rc-btn rc-btn-secondary rc-btn-sm"
                                onClick={() => setBillInvoice(invoice)}
                              >
                                <CardIcon size={13} />
                                Bill
                              </button>
                            ) : invoice.outstandingSen > 0 ? (
                              <span className="rc-cell-sub">
                                Due {formatIsoDate(invoice.dueDate)}
                              </span>
                            ) : null}
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ padding: "0 20px" }}>
              <div className="rc-progress" aria-hidden="true">
                <span style={{ width: `${paidPercent}%` }} />
              </div>
              <div className="rc-inline-note" style={{ marginTop: 8 }}>
                <CheckIcon size={12} />
                {formatMoney(paidSen)} collected of {formatMoney(billedSen)}
              </div>
            </div>
          </div>
        </section>

        <div className="rc-detail-side">
          <section className="rc-panel">
            <div className="rc-panel-head">
              <div>
                <h3 className="rc-panel-title">Payments</h3>
                <p className="rc-panel-sub">
                  {pendingPayments.length > 0
                    ? `${pendingPayments.length} waiting for approval`
                    : "All submissions reviewed"}
                </p>
              </div>
            </div>
            <div className="rc-panel-body">
              {payments.length === 0 ? (
                <div className="rc-empty-sm">No payments recorded yet.</div>
              ) : (
                <div className="rc-payment-list">
                  {payments.map((payment) => (
                    <div key={payment.id} className="rc-payment">
                      <div className="rc-payment-head">
                        <div>
                          <div className="rc-payment-amount">
                            {formatMoney(payment.amountSen)}
                          </div>
                          <div className="rc-payment-meta">
                            {payment.method === "cash" ? "Cash" : "Bank transfer"}
                            {payment.reference ? ` · ${payment.reference}` : ""}
                          </div>
                        </div>
                        <StatusBadge status={payment.status} />
                      </div>
                      <div className="rc-payment-meta">
                        Submitted {formatDateTime(payment.createdAt)}
                        {payment.approvedAt
                          ? ` · Approved ${formatDateTime(payment.approvedAt)}`
                          : ""}
                      </div>

                      {payment.rejectionReason || payment.voidReason ? (
                        <div className="rc-payment-reason">
                          {payment.rejectionReason ?? payment.voidReason}
                        </div>
                      ) : null}

                      <div className="rc-payment-actions">
                        {payment.slipPath ? (
                          <button
                            type="button"
                            className="rc-btn rc-btn-ghost rc-btn-sm"
                            onClick={() => openSlip(payment.slipPath!)}
                            disabled={slipLoading === payment.slipPath}
                          >
                            <ExternalIcon size={12} />
                            {slipLoading === payment.slipPath
                              ? "Opening…"
                              : "View slip"}
                          </button>
                        ) : null}

                        {role === "manager" && payment.status === "pending" ? (
                          <>
                            <button
                              type="button"
                              className="rc-btn rc-btn-primary rc-btn-sm"
                              onClick={() =>
                                setAction({ name: "approve", payment })
                              }
                            >
                              <CheckIcon size={12} />
                              Approve
                            </button>
                            <button
                              type="button"
                              className="rc-btn rc-btn-danger rc-btn-sm"
                              onClick={() =>
                                setAction({ name: "reject", payment })
                              }
                            >
                              Reject
                            </button>
                          </>
                        ) : null}

                        {role === "manager" &&
                        (payment.status === "pending" ||
                          payment.status === "approved") ? (
                          <button
                            type="button"
                            className="rc-btn rc-btn-ghost rc-btn-sm"
                            onClick={() => setAction({ name: "void", payment })}
                          >
                            Void
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="rc-panel">
            <div className="rc-panel-head">
              <div>
                <h3 className="rc-panel-title">Resident</h3>
                <p className="rc-panel-sub">Primary tenancy contact.</p>
              </div>
            </div>
            <div className="rc-panel-body">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="rc-avatar">
                  {initials(lease.tenant.fullName)}
                </div>
                <div>
                  <div className="rc-cell-main">{lease.tenant.fullName}</div>
                  <div className="rc-cell-sub">Tenant of record</div>
                </div>
              </div>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 7,
                  marginTop: 13,
                  paddingTop: 12,
                  borderTop: "1px solid var(--line)",
                }}
              >
                <div className="rc-inline-note">
                  <MailIcon size={13} />
                  {lease.tenant.email}
                </div>
                <div className="rc-inline-note">
                  <PhoneIcon size={13} />
                  {lease.tenant.phone ?? "No phone recorded"}
                </div>
              </div>
            </div>
          </section>

          <section className="rc-panel">
            <div className="rc-panel-head">
              <div>
                <h3 className="rc-panel-title">Lease terms</h3>
              </div>
            </div>
            <div className="rc-panel-body">
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 12,
                }}
              >
                <div>
                  <div className="rc-fact-label">Deposit held</div>
                  <div className="rc-cell-money" style={{ marginTop: 4 }}>
                    {formatMoney(lease.depositSen)}
                  </div>
                </div>
                <div>
                  <div className="rc-fact-label">Invoice count</div>
                  <div className="rc-cell-money" style={{ marginTop: 4 }}>
                    {invoices.filter((invoice) => invoice.voidedAt === null).length}
                  </div>
                </div>
                <div>
                  <div className="rc-fact-label">Created</div>
                  <div className="rc-cell-sub" style={{ marginTop: 4 }}>
                    {formatIsoDate(lease.createdAt)}
                  </div>
                </div>
                <div>
                  <div className="rc-fact-label">Status</div>
                  <div className="rc-cell-sub" style={{ marginTop: 4 }}>
                    {lease.status === "active" ? "In force" : lease.status}
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      <RecordPaymentDialog
        open={paymentOpen}
        detail={detail}
        role={role}
        request={request}
        notify={notify}
        onClose={() => setPaymentOpen(false)}
        onDone={onChanged}
      />

      <PaymentActionDialog
        open={action !== null}
        action={action?.name ?? "approve"}
        payment={action?.payment ?? null}
        request={request}
        notify={notify}
        onClose={() => setAction(null)}
        onDone={onChanged}
      />

      <GatewayBillDialog
        open={billInvoice !== null}
        leaseId={lease.id}
        invoiceId={billInvoice?.id ?? ""}
        invoiceLabel={billInvoice ? invoiceLabel(billInvoice) : ""}
        amountSen={billInvoice?.outstandingSen ?? 0}
        request={request}
        notify={notify}
        onClose={() => setBillInvoice(null)}
      />
    </section>
  );
}
