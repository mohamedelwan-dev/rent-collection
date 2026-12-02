"use client";

import { useMemo, useState } from "react";
import {
  BuildingIcon,
  ChevronRightIcon,
  PlusIcon,
  SearchIcon,
} from "@/components/rent-collection/icons";
import {
  EmptyState,
  LoadingPanel,
  StatusBadge,
} from "@/components/rent-collection/ui";
import type { LeaseSummary, Role } from "@/lib/api-types";
import { formatIsoDate, formatMoney } from "@/lib/format";

type Filter = "all" | "attention" | "active";

function summaryStatus(lease: LeaseSummary): string {
  if (lease.totals.overdueCount > 0) {
    return "overdue";
  }
  if (lease.totals.pendingPaymentCount > 0) {
    return "pending";
  }
  if (lease.status === "active") {
    return "active";
  }
  return lease.status;
}

export function LeasesView({
  leases,
  loading,
  role,
  onOpenLease,
  onNewLease,
}: {
  leases: LeaseSummary[];
  loading: boolean;
  role: Role;
  onOpenLease: (leaseId: string) => void;
  onNewLease: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return leases.filter((lease) => {
      if (filter === "attention") {
        if (
          lease.totals.overdueCount === 0 &&
          lease.totals.pendingPaymentCount === 0
        ) {
          return false;
        }
      }
      if (filter === "active" && lease.status !== "active") {
        return false;
      }
      if (!normalized) {
        return true;
      }
      return [
        lease.unit.label,
        lease.unit.address ?? "",
        lease.tenant.fullName,
        lease.tenant.email,
      ].some((value) => value.toLowerCase().includes(normalized));
    });
  }, [leases, query, filter]);

  const isTenant = role === "tenant";

  return (
    <section className="rc-view">
      <div className="rc-section-head">
        <div>
          <h2 className="rc-section-title">
            {isTenant ? "My lease" : "Leases"}
          </h2>
          <p className="rc-section-copy">
            {isTenant
              ? "Your current tenancy, invoices, and payment history."
              : `${leases.length} lease${leases.length === 1 ? "" : "s"} in this portfolio.`}
          </p>
        </div>
        {role === "manager" ? (
          <div className="rc-actions">
            <button
              type="button"
              className="rc-btn rc-btn-primary"
              onClick={onNewLease}
            >
              <PlusIcon size={15} />
              New lease
            </button>
          </div>
        ) : null}
      </div>

      {!isTenant ? (
        <div className="rc-toolbar">
          <div className="rc-search">
            <SearchIcon size={15} />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search unit, resident, or email"
              aria-label="Search leases"
            />
          </div>
          <div className="rc-filter-chips" role="group" aria-label="Filter leases">
            {(
              [
                ["all", "All"],
                ["attention", "Needs attention"],
                ["active", "Active"],
              ] as Array<[Filter, string]>
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`rc-chip${filter === value ? " is-active" : ""}`}
                onClick={() => setFilter(value)}
                aria-pressed={filter === value}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {loading ? (
        <LoadingPanel rows={5} />
      ) : filtered.length === 0 ? (
        <div className="rc-panel">
          <EmptyState
            icon={<BuildingIcon size={21} />}
            title={leases.length === 0 ? "No leases yet" : "No matching leases"}
            copy={
              leases.length === 0
                ? role === "manager"
                  ? "Create the first lease to generate its invoice schedule."
                  : "No leases are linked to this portfolio yet."
                : "Try a different search or filter."
            }
            action={
              role === "manager" && leases.length === 0 ? (
                <button
                  type="button"
                  className="rc-btn rc-btn-primary"
                  onClick={onNewLease}
                >
                  <PlusIcon size={15} />
                  New lease
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="rc-table-wrap">
          <table className="rc-table">
            <thead>
              <tr>
                <th>Unit</th>
                <th>{isTenant ? "Tenancy" : "Resident"}</th>
                <th>Term</th>
                <th>Monthly rent</th>
                <th>Outstanding</th>
                <th>Status</th>
                <th aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((lease) => (
                <tr
                  key={lease.id}
                  className="is-clickable"
                  onClick={() => onOpenLease(lease.id)}
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onOpenLease(lease.id);
                    }
                  }}
                >
                  <td>
                    <div className="rc-cell-with-icon">
                      <div className="rc-avatar rc-avatar-sm">
                        {lease.unit.label.slice(0, 3)}
                      </div>
                      <span>
                        <span className="rc-cell-main">
                          Unit {lease.unit.label}
                        </span>
                        <span className="rc-cell-sub">
                          {lease.unit.address ?? lease.organizationName}
                        </span>
                      </span>
                    </div>
                  </td>
                  <td>
                    <span className="rc-cell-main">{lease.tenant.fullName}</span>
                    <span className="rc-cell-sub">{lease.tenant.email}</span>
                  </td>
                  <td>
                    <span className="rc-cell-main">
                      {formatIsoDate(lease.startDate)}
                    </span>
                    <span className="rc-cell-sub">
                      to {formatIsoDate(lease.endDate)}
                    </span>
                  </td>
                  <td>
                    <span className="rc-cell-money">
                      {formatMoney(lease.monthlyRentSen)}
                    </span>
                    <span className="rc-cell-sub">
                      {lease.totals.invoiceCount} invoices
                    </span>
                  </td>
                  <td>
                    <span
                      className={`rc-cell-money${
                        lease.totals.outstandingSen === 0 ? " is-muted" : ""
                      }`}
                    >
                      {formatMoney(lease.totals.outstandingSen)}
                    </span>
                    <span className="rc-cell-sub">
                      {lease.nextDueDate
                        ? `Next ${formatIsoDate(lease.nextDueDate)}`
                        : "Settled"}
                    </span>
                  </td>
                  <td>
                    <StatusBadge status={summaryStatus(lease)} />
                  </td>
                  <td>
                    <ChevronRightIcon
                      size={15}
                      style={{ color: "var(--muted-2)" }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
