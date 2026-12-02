"use client";

/* eslint-disable react-hooks/set-state-in-effect */

import { useEffect, useState, type FormEvent } from "react";
import {
  AlertIcon,
  CalendarIcon,
  CheckIcon,
  CopyIcon,
  FileIcon,
  WalletIcon,
} from "@/components/rent-collection/icons";
import { Modal, StatusBadge, type ToastState } from "@/components/rent-collection/ui";
import type {
  CreateLeaseResult,
  GatewayBillResult,
  LeaseDetail,
  LeaseOptions,
  LeasePayment,
  PaymentMutationResult,
  Role,
} from "@/lib/api-types";
import { addMonthsClamped, parseRinggitToSen } from "@/lib/billing";
import {
  errorMessage,
  type AuthorizedRequest,
} from "@/lib/client-api";
import {
  addDays,
  currentIsoDate,
  formatDateTime,
  formatIsoDate,
  formatMoney,
} from "@/lib/format";
import { getBrowserSupabase } from "@/lib/supabase/browser";

type Notify = (toast: Omit<ToastState, "id">) => void;

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
}

function isUuidSupported(): boolean {
  return typeof crypto !== "undefined" && "randomUUID" in crypto;
}

function newKey(): string {
  if (isUuidSupported()) {
    return crypto.randomUUID();
  }
  return `key-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function RecordPaymentDialog({
  open,
  detail,
  role,
  request,
  notify,
  onClose,
  onDone,
}: {
  open: boolean;
  detail: LeaseDetail;
  role: Role;
  request: AuthorizedRequest;
  notify: Notify;
  onClose: () => void;
  onDone: () => void;
}) {
  const outstandingSen = detail.invoices.reduce(
    (sum, invoice) => sum + Math.max(invoice.outstandingSen, 0),
    0,
  );
  const isTenant = role === "tenant";
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"cash" | "bank_transfer">(
    isTenant ? "bank_transfer" : "bank_transfer",
  );
  const [reference, setReference] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(newKey);

  useEffect(() => {
    if (!open) {
      return;
    }
    setAmount(outstandingSen > 0 ? (outstandingSen / 100).toFixed(2) : "");
    setMethod(isTenant ? "bank_transfer" : "bank_transfer");
    setReference("");
    setFile(null);
    setError(null);
    setSubmitting(false);
    setIdempotencyKey(newKey());
  }, [open, outstandingSen, isTenant]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    let amountSen = 0;
    try {
      amountSen = parseRinggitToSen(amount);
    } catch (caught) {
      setError(errorMessage(caught));
      return;
    }

    if (amountSen <= 0) {
      setError("Enter an amount greater than zero.");
      return;
    }
    if (amountSen > outstandingSen) {
      setError(
        `Amount exceeds the outstanding balance of ${formatMoney(outstandingSen)}.`,
      );
      return;
    }
    if (isTenant && !file) {
      setError("Upload your bank transfer slip before submitting.");
      return;
    }
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        setError("Slip must be 5 MB or smaller.");
        return;
      }
      const allowed = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
      if (file.type && !allowed.includes(file.type)) {
        setError("Slip must be a JPG, PNG, WEBP, or PDF file.");
        return;
      }
    }

    setSubmitting(true);
    try {
      let slipPath: string | undefined;

      if (file) {
        const supabase = getBrowserSupabase();
        const session = await supabase.auth.getSession();
        if (!session.data.session) {
          throw new Error("Your session has expired. Sign in again.");
        }

        const path = `${detail.lease.orgId}/${detail.lease.id}/${newKey()}-${sanitizeFileName(file.name)}`;
        const upload = await supabase.storage
          .from("payment-slips")
          .upload(path, file, {
            contentType: file.type || "application/octet-stream",
            upsert: false,
          });

        if (upload.error) {
          throw new Error(`Slip upload failed: ${upload.error.message}`);
        }
        slipPath = path;
      }

      const result = await request<PaymentMutationResult>(
        `/api/leases/${detail.lease.id}/payments`,
        {
          method: "POST",
          body: {
            amountSen,
            method: isTenant ? "bank_transfer" : method,
            ...(slipPath ? { slipPath } : {}),
            ...(reference.trim() ? { reference: reference.trim() } : {}),
            idempotencyKey,
          },
        },
      );

      notify({
        type: "success",
        title:
          result.status === "approved"
            ? "Payment recorded"
            : "Payment submitted",
        message:
          result.status === "approved"
            ? `${formatMoney(result.amountSen)} applied to the lease.`
            : `${formatMoney(result.amountSen)} is waiting for manager approval.`,
      });
      onDone();
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Record a payment"
      description={`Unit ${detail.lease.unit.label} · ${detail.lease.tenant.fullName} · ${formatMoney(outstandingSen)} outstanding`}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="rc-btn rc-btn-ghost"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            type="submit"
            form="payment-form"
            className="rc-btn rc-btn-primary"
            disabled={submitting || outstandingSen === 0}
          >
            {submitting
              ? "Submitting…"
              : isTenant
                ? "Submit for approval"
                : "Record payment"}
          </button>
        </>
      }
    >
      <form id="payment-form" onSubmit={handleSubmit}>
        <div className="rc-form-grid">
          <div className="rc-field">
            <label className="rc-label" htmlFor="payment-amount">
              Amount (MYR)
            </label>
            <input
              id="payment-amount"
              className="rc-input"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0.00"
              disabled={outstandingSen === 0}
              required
            />
            <span className="rc-help">
              Maximum {formatMoney(outstandingSen)}
            </span>
          </div>

          <div className="rc-field">
            <label className="rc-label" htmlFor="payment-method">
              Method
            </label>
            {isTenant ? (
              <input
                id="payment-method"
                className="rc-input"
                value="Bank transfer"
                readOnly
              />
            ) : (
              <select
                id="payment-method"
                className="rc-select"
                value={method}
                onChange={(event) =>
                  setMethod(event.target.value as "cash" | "bank_transfer")
                }
              >
                <option value="bank_transfer">Bank transfer</option>
                <option value="cash">Cash</option>
              </select>
            )}
          </div>

          <div className="rc-field is-full">
            <label className="rc-label" htmlFor="payment-reference">
              Reference <span className="rc-label-hint">optional</span>
            </label>
            <input
              id="payment-reference"
              className="rc-input"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="Bank reference or receipt number"
              maxLength={120}
            />
          </div>

          <div className="rc-field is-full">
            <label className="rc-label" htmlFor="payment-slip">
              {isTenant ? "Transfer slip" : "Payment slip"}{" "}
              {!isTenant ? <span className="rc-label-hint">optional</span> : null}
            </label>
            <div className="rc-file">
              <input
                id="payment-slip"
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
              <div className="rc-file-card">
                <FileIcon size={18} />
                <div>
                  <strong>{file ? file.name : "Choose a file"}</strong>
                  {file
                    ? `${(file.size / 1024 / 1024).toFixed(2)} MB selected`
                    : "JPG, PNG, WEBP, or PDF · up to 5 MB"}
                </div>
              </div>
            </div>
          </div>
        </div>

        {isTenant ? (
          <div className="rc-callout">
            <WalletIcon size={14} />
            Transfers are reviewed by your property manager before they are
            applied to your invoices.
          </div>
        ) : null}

        {error ? (
          <div className="rc-form-error" style={{ marginTop: 13 }}>
            {error}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

export function PaymentActionDialog({
  open,
  action,
  payment,
  request,
  notify,
  onClose,
  onDone,
}: {
  open: boolean;
  action: "approve" | "reject" | "void";
  payment: LeasePayment | null;
  request: AuthorizedRequest;
  notify: Notify;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setReason("");
    setError(null);
    setSubmitting(false);
  }, [open, payment, action]);

  const titles = {
    approve: "Approve payment",
    reject: "Reject payment",
    void: "Void payment",
  };
  const descriptions = {
    approve:
      "The amount will be applied to the oldest outstanding invoices on this lease.",
    reject:
      "The payment will be closed without touching any invoice balance. The reason is visible to the submitter.",
    void:
      "Approved allocations will be reversed and the invoices will become outstanding again.",
  };

  async function submit() {
    if (!payment) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await request<PaymentMutationResult>(
        `/api/payments/${payment.id}/${action}`,
        {
          method: "POST",
          ...(action === "approve"
            ? {}
            : { body: { ...(reason.trim() ? { reason: reason.trim() } : {}) } }),
        },
      );
      notify({
        type: "success",
        title: `Payment ${action === "approve" ? "approved" : action === "reject" ? "rejected" : "voided"}`,
        message: `${formatMoney(payment.amountSen)} · ${payment.reference ?? "no reference"}`,
      });
      onDone();
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      title={titles[action]}
      description={
        payment
          ? `${formatMoney(payment.amountSen)} · ${formatDateTime(payment.createdAt)}`
          : undefined
      }
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="rc-btn rc-btn-ghost"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`rc-btn ${action === "approve" ? "rc-btn-primary" : "rc-btn-danger"}`}
            onClick={submit}
            disabled={submitting}
          >
            {submitting ? "Working…" : titles[action]}
          </button>
        </>
      }
    >
      <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)", lineHeight: 1.6 }}>
        {descriptions[action]}
      </p>

      {payment ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            marginTop: 14,
            padding: "10px 12px",
            border: "1px solid var(--line)",
            borderRadius: 9,
            background: "var(--surface-soft)",
          }}
        >
          <span style={{ fontSize: 11.5 }}>
            {payment.method === "cash" ? "Cash" : "Bank transfer"}
            {payment.reference ? ` · ${payment.reference}` : ""}
          </span>
          <StatusBadge status={payment.status} />
        </div>
      ) : null}

      {action !== "approve" ? (
        <div className="rc-field" style={{ marginTop: 14 }}>
          <label className="rc-label" htmlFor="action-reason">
            Reason <span className="rc-label-hint">optional</span>
          </label>
          <textarea
            id="action-reason"
            className="rc-textarea"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={
              action === "reject"
                ? "For example: slip does not match the amount"
                : "For example: payment recorded against the wrong lease"
            }
            maxLength={500}
          />
        </div>
      ) : null}

      {error ? (
        <div className="rc-form-error" style={{ marginTop: 13 }}>
          {error}
        </div>
      ) : null}
    </Modal>
  );
}

export function CreateLeaseDialog({
  open,
  organizationId,
  request,
  notify,
  onClose,
  onCreated,
}: {
  open: boolean;
  organizationId: string;
  request: AuthorizedRequest;
  notify: Notify;
  onClose: () => void;
  onCreated: (leaseId: string) => void;
}) {
  const start = currentIsoDate();
  const [options, setOptions] = useState<LeaseOptions | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [unitId, setUnitId] = useState("");
  const [tenantId, setTenantId] = useState("");
  const [startDate, setStartDate] = useState(start);
  const [endDate, setEndDate] = useState(
    addDays(addMonthsClamped(start, 12), -1),
  );
  const [monthlyRent, setMonthlyRent] = useState("");
  const [deposit, setDeposit] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    let active = true;
    setLoading(true);
    setLoadError(null);
    setError(null);
    setOptions(null);
    setUnitId("");
    setTenantId("");
    setStartDate(currentIsoDate());
    setEndDate(addDays(addMonthsClamped(currentIsoDate(), 12), -1));
    setMonthlyRent("");
    setDeposit("");

    request<LeaseOptions>(
      `/api/lease-options?organizationId=${encodeURIComponent(organizationId)}`,
    )
      .then((data) => {
        if (!active) {
          return;
        }
        setOptions(data);
        const firstUnit = data.units[0];
        if (firstUnit) {
          setUnitId(firstUnit.id);
          setMonthlyRent((firstUnit.monthlyRentSen / 100).toFixed(2));
          setDeposit(((firstUnit.monthlyRentSen * 2) / 100).toFixed(2));
        }
        if (data.tenants[0]) {
          setTenantId(data.tenants[0].id);
        }
      })
      .catch((caught) => {
        if (active) {
          setLoadError(errorMessage(caught));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [open, organizationId, request]);

  function chooseUnit(nextUnitId: string) {
    setUnitId(nextUnitId);
    const unit = options?.units.find((entry) => entry.id === nextUnitId);
    if (unit) {
      setMonthlyRent((unit.monthlyRentSen / 100).toFixed(2));
      setDeposit(((unit.monthlyRentSen * 2) / 100).toFixed(2));
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!unitId || !tenantId) {
      setError("Choose a unit and a tenant.");
      return;
    }
    if (endDate < startDate) {
      setError("End date must be on or after the start date.");
      return;
    }

    let monthlyRentSen: number;
    let depositSen: number;
    try {
      monthlyRentSen = parseRinggitToSen(monthlyRent);
      depositSen = parseRinggitToSen(deposit);
      if (depositSen < 0) {
        throw new Error("Deposit cannot be negative.");
      }
    } catch (caught) {
      setError(errorMessage(caught));
      return;
    }

    setSubmitting(true);
    try {
      const result = await request<CreateLeaseResult>("/api/leases", {
        method: "POST",
        body: {
          unitId,
          tenantId,
          startDate,
          endDate,
          monthlyRentSen,
          depositSen,
        },
      });
      notify({
        type: "success",
        title: "Lease created",
        message: `${result.invoiceCount} invoices generated from the lease schedule.`,
      });
      onCreated(result.leaseId);
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSubmitting(false);
    }
  }

  const available = (options?.units.length ?? 0) > 0;

  return (
    <Modal
      open={open}
      title="Create a lease"
      description={`Unit ${options?.organization.name ?? ""}`.trim()}
      onClose={onClose}
      wide
      footer={
        <>
          <button
            type="button"
            className="rc-btn rc-btn-ghost"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            type="submit"
            form="lease-form"
            className="rc-btn rc-btn-primary"
            disabled={submitting || loading || !available}
          >
            {submitting ? "Creating…" : "Create lease"}
          </button>
        </>
      }
    >
      {loading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
          <div className="rc-skeleton" style={{ height: 42 }} />
          <div className="rc-skeleton" style={{ height: 42 }} />
          <div className="rc-skeleton" style={{ height: 42 }} />
        </div>
      ) : loadError ? (
        <div className="rc-form-error">{loadError}</div>
      ) : !available ? (
        <div className="rc-callout" style={{ marginTop: 0 }}>
          <AlertIcon size={14} />
          Every unit in this portfolio already has an active lease. End a lease
          before creating another.
        </div>
      ) : (
        <form id="lease-form" onSubmit={handleSubmit}>
          <div className="rc-form-grid">
            <div className="rc-field">
              <label className="rc-label" htmlFor="lease-unit">
                Unit
              </label>
              <select
                id="lease-unit"
                className="rc-select"
                value={unitId}
                onChange={(event) => chooseUnit(event.target.value)}
                required
              >
                {options?.units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.label}
                    {unit.address ? ` — ${unit.address}` : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="rc-field">
              <label className="rc-label" htmlFor="lease-tenant">
                Tenant
              </label>
              <select
                id="lease-tenant"
                className="rc-select"
                value={tenantId}
                onChange={(event) => setTenantId(event.target.value)}
                required
              >
                {options?.tenants.map((tenant) => (
                  <option key={tenant.id} value={tenant.id}>
                    {tenant.fullName} · {tenant.email}
                  </option>
                ))}
              </select>
            </div>

            <div className="rc-field">
              <label className="rc-label" htmlFor="lease-start">
                Start date
              </label>
              <input
                id="lease-start"
                className="rc-input"
                type="date"
                value={startDate}
                onChange={(event) => {
                  setStartDate(event.target.value);
                  if (event.target.value > endDate) {
                    setEndDate(event.target.value);
                  }
                }}
                required
              />
            </div>

            <div className="rc-field">
              <label className="rc-label" htmlFor="lease-end">
                End date
              </label>
              <input
                id="lease-end"
                className="rc-input"
                type="date"
                value={endDate}
                min={startDate}
                onChange={(event) => setEndDate(event.target.value)}
                required
              />
            </div>

            <div className="rc-field">
              <label className="rc-label" htmlFor="lease-rent">
                Monthly rent (MYR)
              </label>
              <input
                id="lease-rent"
                className="rc-input"
                inputMode="decimal"
                value={monthlyRent}
                onChange={(event) => setMonthlyRent(event.target.value)}
                required
              />
            </div>

            <div className="rc-field">
              <label className="rc-label" htmlFor="lease-deposit">
                Deposit (MYR)
              </label>
              <input
                id="lease-deposit"
                className="rc-input"
                inputMode="decimal"
                value={deposit}
                onChange={(event) => setDeposit(event.target.value)}
                required
              />
            </div>
          </div>

          <div className="rc-callout">
            <CalendarIcon size={14} />
            The rent and deposit invoices are generated automatically from this
            date range, including proration for a partial first or last month.
          </div>

          {error ? (
            <div className="rc-form-error" style={{ marginTop: 13 }}>
              {error}
            </div>
          ) : null}
        </form>
      )}
    </Modal>
  );
}

export function GatewayBillDialog({
  open,
  leaseId,
  invoiceId,
  invoiceLabel,
  amountSen,
  request,
  notify,
  onClose,
}: {
  open: boolean;
  leaseId: string;
  invoiceId: string;
  invoiceLabel: string;
  amountSen: number;
  request: AuthorizedRequest;
  notify: Notify;
  onClose: () => void;
}) {
  const [bill, setBill] = useState<GatewayBillResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !invoiceId) {
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);
    setBill(null);

    request<GatewayBillResult>(`/api/leases/${leaseId}/gateway-bills`, {
      method: "POST",
      body: { invoiceId },
    })
      .then((data) => {
        if (active) {
          setBill(data);
        }
      })
      .catch((caught) => {
        if (active) {
          setError(errorMessage(caught));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [open, leaseId, invoiceId, request]);

  async function copyReference() {
    if (!bill) {
      return;
    }
    try {
      await navigator.clipboard.writeText(bill.billRef);
      notify({
        type: "success",
        title: "Bill reference copied",
        message: "Share it with the payer or gateway.",
      });
    } catch {
      notify({
        type: "error",
        title: "Could not copy",
        message: "Select and copy the reference manually.",
      });
    }
  }

  return (
    <Modal
      open={open}
      title="Gateway bill"
      description={`${invoiceLabel} · ${formatMoney(amountSen)}`}
      onClose={onClose}
      footer={
        <button type="button" className="rc-btn rc-btn-primary" onClick={onClose}>
          Done
        </button>
      }
    >
      {loading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="rc-skeleton" style={{ height: 14, width: "70%" }} />
          <div className="rc-skeleton" style={{ height: 44 }} />
        </div>
      ) : error ? (
        <div className="rc-form-error">{error}</div>
      ) : bill ? (
        <div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <span className="rc-label">Bill reference</span>
            <span className="rc-badge is-pending">Pending</span>
          </div>
          <div className="rc-bill-ref">
            <code>{bill.billRef}</code>
            <button
              type="button"
              className="rc-icon-btn"
              onClick={copyReference}
              aria-label="Copy bill reference"
              style={{ width: 30, height: 30 }}
            >
              <CopyIcon size={14} />
            </button>
          </div>
          <div className="rc-callout">
            <CheckIcon size={14} />
            This reference is ready for the payment gateway. Settlement is
            applied only after a signed gateway webhook confirms payment.
            {bill.expiresAt
              ? ` The bill expires ${formatDateTime(bill.expiresAt)}.`
              : ""}
          </div>
          <div
            style={{
              marginTop: 11,
              color: "var(--muted)",
              fontSize: 10.5,
            }}
          >
            Created {formatIsoDate(new Date().toISOString())} · Provider{" "}
            {bill.status === "pending" ? "simulated" : bill.status}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
