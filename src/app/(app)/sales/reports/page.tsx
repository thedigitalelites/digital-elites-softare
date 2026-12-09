import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Stat, StatRow } from "@/components/sales-ui";
import { PageHeader } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { formatMoney } from "@/lib/money";
import type { ForecastBucket } from "@/lib/sales";
import { getSalesReport } from "@/lib/sales-data";
import { getToday, getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Sales reports" };

const monthName = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
const monthLabel = (key: string) => monthName.format(new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1)));

function Report({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mb-10" aria-labelledby={id}>
      <h2 id={id} className="section-title">
        {title}
      </h2>
      {note ? <p className="hint mb-2">{note}</p> : <div className="mb-2" />}
      {children}
    </section>
  );
}

/** A horizontal bar sized against the largest value in its table. */
function Bar({ value, max, color }: { value: number; max: number; color?: string }) {
  const width = max > 0 ? Math.max(value > 0 ? 2 : 0, Math.round((value / max) * 100)) : 0;
  return (
    <span className="block h-2.5 w-full min-w-24 overflow-hidden rounded-full bg-canvas" aria-hidden>
      <span className="block h-full rounded-full" style={{ width: `${width}%`, background: color ?? "var(--brand)" }} />
    </span>
  );
}

export default async function SalesReportsPage() {
  const user = await requireCan("deals");
  const [{ today }, ws] = await Promise.all([getToday(), getWorkspace()]);
  const report = await getSalesReport(user, today);
  const currency = ws?.currency ?? "USD";
  // For roles that may not see money on deals the report arrives with every amount zeroed and
  // `money` false; each amount then reads "Hidden" and the counts and rates stay.
  const money = (minor: number) => (report.money ? formatMoney(minor, currency) : "Hidden");
  const stageMax = Math.max(0, ...report.byStage.map((s) => s.total));
  const { forecast } = report;
  const forecastRows: { label: string; bucket: ForecastBucket; muted?: boolean }[] = [
    ...(forecast.overdue.count > 0 ? [{ label: "Close date already passed", bucket: forecast.overdue }] : []),
    ...forecast.months.map((bucket) => ({ label: monthLabel(bucket.key), bucket })),
    ...(forecast.later.count > 0 ? [{ label: "Later", bucket: forecast.later }] : []),
    ...(forecast.undated.count > 0 ? [{ label: "No close date", bucket: forecast.undated }] : []),
  ];
  const forecastMax = Math.max(0, ...forecastRows.map((r) => r.bucket.weighted));
  const closedNote = `Deals closed in the last ${report.days} days.`;

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Sales reports"
        description="Where the pipeline stands today, what is likely to close, and how the last three months went."
      />
      {report.money ? null : <p className="alert mb-5 bg-canvas text-body">Your role does not include money on deals, so values are hidden. Counts and rates are shown.</p>}

      <StatRow>
        <Stat value={money(report.openTotal)} label={`open pipeline, ${report.openCount} ${report.openCount === 1 ? "deal" : "deals"}`} />
        <Stat value={money(report.openWeighted)} label="weighted forecast" />
        <Stat value={money(report.wonTotal)} label={`won in ${report.days} days, ${report.wonCount} ${report.wonCount === 1 ? "deal" : "deals"}`} />
        <Stat value={report.winRate === null ? "No data" : `${report.winRate}%`} label="win rate" />
        <Stat value={report.averageDaysToWin === null ? "No data" : `${report.averageDaysToWin} days`} label="average time to win" />
      </StatRow>

      <Report
        id="report-stages"
        title="Pipeline by stage"
        note="Weighted value is the stage total multiplied by that stage's chance of winning."
      >
        <div className="overflow-x-auto">
          <table className="table min-w-[40rem]">
            <thead>
              <tr>
                <th>Stage</th>
                <th className="w-[30%]">Share of pipeline</th>
                <th className="text-right">Deals</th>
                <th className="text-right">Value</th>
                <th className="text-right">Weighted</th>
              </tr>
            </thead>
            <tbody>
              {report.byStage.map((s) => (
                <tr key={s.id}>
                  <td className="font-semibold text-ink">
                    {s.name} <span className="tabular font-normal text-muted">{s.probability}%</span>
                  </td>
                  <td>
                    <Bar value={s.total} max={stageMax} color={s.color} />
                  </td>
                  <td className="tabular text-right">{s.count}</td>
                  <td className="tabular text-right">{money(s.total)}</td>
                  <td className="tabular text-right font-semibold text-ink">{money(s.weighted)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Report>

      <Report id="report-forecast" title="Forecast by expected close" note="Open deals grouped by the month they are expected to close.">
        {report.openCount === 0 ? (
          <p className="text-muted">No open deals to forecast.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table min-w-[40rem]">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="w-[30%]">Share of forecast</th>
                  <th className="text-right">Deals</th>
                  <th className="text-right">Value</th>
                  <th className="text-right">Weighted</th>
                </tr>
              </thead>
              <tbody>
                {forecastRows.map((r) => (
                  <tr key={r.bucket.key}>
                    <td className={r.bucket.key === "overdue" ? "font-semibold text-danger" : "font-semibold text-ink"}>{r.label}</td>
                    <td>
                      <Bar value={r.bucket.weighted} max={forecastMax} />
                    </td>
                    <td className="tabular text-right">{r.bucket.count}</td>
                    <td className="tabular text-right">{money(r.bucket.total)}</td>
                    <td className="tabular text-right font-semibold text-ink">{money(r.bucket.weighted)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Report>

      <Report id="report-owners" title="By owner" note={`Open pipeline today, and deals won in the last ${report.days} days.`}>
        {report.owners.length === 0 ? (
          <p className="text-muted">No deals yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table min-w-[40rem]">
              <thead>
                <tr>
                  <th>Owner</th>
                  <th className="text-right">Open deals</th>
                  <th className="text-right">Open value</th>
                  <th className="text-right">Weighted</th>
                  <th className="text-right">Won</th>
                  <th className="text-right">Won value</th>
                </tr>
              </thead>
              <tbody>
                {report.owners.map((o) => (
                  <tr key={o.name}>
                    <td className="font-semibold text-ink">{o.name}</td>
                    <td className="tabular text-right">{o.openCount}</td>
                    <td className="tabular text-right">{money(o.openTotal)}</td>
                    <td className="tabular text-right">{money(o.openWeighted)}</td>
                    <td className="tabular text-right">{o.wonCount}</td>
                    <td className="tabular text-right font-semibold text-ink">{money(o.wonTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Report>

      <div className="grid gap-x-10 lg:grid-cols-2">
        <Report id="report-sources" title="Where leads came from" note={`Leads received in the last ${report.days} days.`}>
          {report.sources.length === 0 ? (
            <p className="text-muted">No leads in this period.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Source</th>
                  <th className="text-right">Leads</th>
                  <th className="text-right">Converted</th>
                  <th className="text-right">Rate</th>
                </tr>
              </thead>
              <tbody>
                {report.sources.map((s) => (
                  <tr key={s.source}>
                    <td className="font-semibold text-ink">{s.source}</td>
                    <td className="tabular text-right">{s.total}</td>
                    <td className="tabular text-right">{s.converted}</td>
                    <td className="tabular text-right">{Math.round((s.converted / s.total) * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Report>

        <Report id="report-lost" title="Why deals were lost" note={closedNote}>
          {report.lostReasons.length === 0 ? (
            <p className="text-muted">No deals lost in this period.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Reason</th>
                  <th className="text-right">Deals</th>
                  <th className="text-right">Value</th>
                </tr>
              </thead>
              <tbody>
                {report.lostReasons.map((r) => (
                  <tr key={r.reason}>
                    <td className="font-semibold text-ink">{r.reason}</td>
                    <td className="tabular text-right">{r.count}</td>
                    <td className="tabular text-right">{money(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Report>
      </div>
    </div>
  );
}
