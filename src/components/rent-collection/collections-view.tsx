"use client";

import {
  ChartIcon,
  DownloadIcon,
  WalletIcon,
} from "@/components/rent-collection/icons";
import {
  EmptyState,
  LoadingPanel,
  type ToastState,
} from "@/components/rent-collection/ui";
import type { CollectionsReport } from "@/lib/api-types";
import {
  addMonths,
  currentMonth,
  formatCompactMoney,
  formatMoney,
  formatMonth,
  formatMonthLong,
} from "@/lib/format";

type Notify = (toast: Omit<ToastState, "id">) => void;

export function CollectionsView({
  report,
  loading,
  error,
  from,
  to,
  orgName,
  orgSlug,
  onRangeChange,
  notify,
}: {
  report: CollectionsReport | null;
  loading: boolean;
  error: string | null;
  from: string;
  to: string;
  orgName: string;
  orgSlug: string;
  onRangeChange: (from: string, to: string) => void;
  notify: Notify;
}) {
  const now = currentMonth();
  const year = now.slice(0, 4);
  const presets: Array<{ label: string; from: string; to: string }> = [
    { label: "This month", from: now, to: now },
    { label: "Last 6 months", from: addMonths(now, -5), to: now },
    { label: "Year to date", from: `${year}-01`, to: now },
    { label: "Full year", from: `${year}-01`, to: `${year}-12` },
  ];

  const months = report?.months ?? [];
  const max = Math.max(...months.map((month) => month.totalSen), 1);
  const average =
    report && report.paymentCount > 0
      ? Math.round(report.totalSen / report.paymentCount)
      : 0;
  const activeMonths = months.filter((month) => month.paymentCount > 0).length;

  function downloadCsv() {
    if (!report) {
      return;
    }

    const rows = [
      ["Month", "Collected (MYR)", "Approved payments"],
      ...report.months.map((month) => [
        month.month,
        (month.totalSen / 100).toFixed(2),
        String(month.paymentCount),
      ]),
      ["Total", (report.totalSen / 100).toFixed(2), String(report.paymentCount)],
    ];

    const csv = rows
      .map((row) =>
        row
          .map((cell) =>
            /[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell,
          )
          .join(","),
      )
      .join("\r\n");

    const blob = new Blob([`\ufeff${csv}`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `collections-${orgSlug}-${report.from}-${report.to}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    notify({
      type: "success",
      title: "Report exported",
      message: `${formatMonth(report.from)} – ${formatMonth(report.to)} · ${report.paymentCount} payments.`,
    });
  }

  return (
    <section className="rc-view">
      <div className="rc-section-head">
        <div>
          <h2 className="rc-section-title">Collections</h2>
          <p className="rc-section-copy">
            Approved payments recorded for {orgName}.
          </p>
        </div>
        <div className="rc-actions">
          <button
            type="button"
            className="rc-btn rc-btn-secondary"
            onClick={downloadCsv}
            disabled={!report || loading}
          >
            <DownloadIcon size={14} />
            Download CSV
          </button>
        </div>
      </div>

      <section className="rc-panel" style={{ marginBottom: 13 }}>
        <div className="rc-panel-body" style={{ paddingBottom: 16 }}>
          <div className="rc-presets">
            {presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={`rc-chip${from === preset.from && to === preset.to ? " is-active" : ""}`}
                onClick={() => onRangeChange(preset.from, preset.to)}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="rc-range">
            <div className="rc-field">
              <label className="rc-label" htmlFor="range-from">
                From month
              </label>
              <input
                id="range-from"
                className="rc-input"
                type="month"
                value={from}
                onChange={(event) => {
                  if (event.target.value) {
                    onRangeChange(event.target.value, to);
                  }
                }}
              />
            </div>
            <div className="rc-field">
              <label className="rc-label" htmlFor="range-to">
                To month
              </label>
              <input
                id="range-to"
                className="rc-input"
                type="month"
                value={to}
                onChange={(event) => {
                  if (event.target.value) {
                    onRangeChange(from, event.target.value);
                  }
                }}
              />
            </div>
            <div
              className="rc-inline-note"
              style={{ paddingBottom: 10, marginLeft: 3 }}
            >
              <ChartIcon size={13} />
              Up to 120 months per report
            </div>
          </div>
        </div>
      </section>

      {error ? <div className="rc-form-error" style={{ marginBottom: 13 }}>{error}</div> : null}

      {loading && !report ? (
        <LoadingPanel rows={4} />
      ) : !report ? (
        <div className="rc-panel">
          <EmptyState
            icon={<ChartIcon size={21} />}
            title="No report loaded"
            copy="Choose a valid month range to see approved collections."
          />
        </div>
      ) : (
        <>
          <div className="rc-collections-layout">
            <section className="rc-panel">
              <div className="rc-panel-head">
                <div>
                  <h3 className="rc-panel-title">Monthly collections</h3>
                  <p className="rc-panel-sub">
                    {formatMonthLong(report.from)} – {formatMonthLong(report.to)}
                  </p>
                </div>
                <span className="rc-cell-sub">
                  {report.months.length} month
                  {report.months.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="rc-panel-body">
                {report.paymentCount === 0 ? (
                  <EmptyState
                    icon={<WalletIcon size={20} />}
                    title="No approved payments"
                    copy="There were no approved payments in this month range."
                  />
                ) : (
                  <div style={{ overflowX: "auto", paddingBottom: 3 }}>
                    <div
                      className="rc-chart rc-chart-large"
                      style={{
                        minWidth: Math.max(0, months.length * 48),
                      }}
                    >
                      {months.map((month) => {
                        const height =
                          month.totalSen === 0
                            ? 0
                            : Math.max(
                                3,
                                Math.round((month.totalSen / max) * 100),
                              );
                        return (
                          <div
                            key={month.month}
                            className={`rc-bar-col${month.month === now ? " is-current" : ""}`}
                            title={`${formatMonth(month.month)}: ${formatMoney(month.totalSen)}`}
                          >
                            <div className="rc-bar-value">
                              {month.totalSen > 0
                                ? formatCompactMoney(month.totalSen).replace(
                                    "RM ",
                                    "",
                                  )
                                : ""}
                            </div>
                            <div className="rc-bar-track">
                              <div
                                className="rc-bar"
                                style={{ height: `${height}%` }}
                              />
                            </div>
                            <div className="rc-bar-label">
                              {formatMonth(month.month)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </section>

            <section className="rc-panel">
              <div className="rc-panel-head">
                <div>
                  <h3 className="rc-panel-title">Summary</h3>
                  <p className="rc-panel-sub">Approved payments only.</p>
                </div>
              </div>
              <div className="rc-panel-body">
                <div className="rc-label">Total collected</div>
                <div className="rc-report-total">
                  {formatMoney(report.totalSen)}
                </div>
                <dl className="rc-report-meta">
                  <div>
                    <dt>Payments</dt>
                    <dd>{report.paymentCount}</dd>
                  </div>
                  <div>
                    <dt>Average</dt>
                    <dd>{formatMoney(average)}</dd>
                  </div>
                  <div>
                    <dt>Active months</dt>
                    <dd>
                      {activeMonths}/{report.months.length}
                    </dd>
                  </div>
                </dl>
                <div className="rc-callout" style={{ marginTop: 16 }}>
                  <WalletIcon size={14} />
                  Totals follow the manager approval date, grouped by month in
                  Malaysia time.
                </div>
              </div>
            </section>
          </div>

          <section className="rc-panel" style={{ marginTop: 13 }}>
            <div className="rc-panel-head">
              <div>
                <h3 className="rc-panel-title">Month by month</h3>
                <p className="rc-panel-sub">
                  Zeros are months with no approved payments.
                </p>
              </div>
            </div>
            <div
              className="rc-panel-body"
              style={{ paddingLeft: 0, paddingRight: 0, paddingBottom: 0 }}
            >
              <div
                className="rc-table-wrap"
                style={{
                  border: 0,
                  borderRadius: 0,
                  boxShadow: "none",
                }}
              >
                <table className="rc-table rc-month-table">
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th>Approved payments</th>
                      <th>Collected</th>
                      <th>Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.months.map((month) => {
                      const share =
                        report.totalSen === 0
                          ? 0
                          : Math.round(
                              (month.totalSen / report.totalSen) * 100,
                            );
                      return (
                        <tr key={month.month}>
                          <td>
                            <span className="rc-cell-main">
                              {formatMonthLong(month.month)}
                            </span>
                          </td>
                          <td>{month.paymentCount}</td>
                          <td>
                            <span
                              className={`rc-cell-money${
                                month.totalSen === 0 ? " is-muted" : ""
                              }`}
                            >
                              {formatMoney(month.totalSen)}
                            </span>
                          </td>
                          <td style={{ width: 150 }}>
                            <div className="rc-progress" style={{ marginTop: 0 }}>
                              <span
                                style={{
                                  width: `${share}%`,
                                  background:
                                    month.month === now
                                      ? "var(--green)"
                                      : "var(--forest-3)",
                                }}
                              />
                            </div>
                            <span className="rc-cell-sub">{share}%</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </>
      )}
    </section>
  );
}
