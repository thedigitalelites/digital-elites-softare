import { Download } from "lucide-react";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { PipelineBoard } from "@/components/pipeline";
import { DealCreateForm } from "@/components/sales-forms";
import { DealTable, Stat, StatRow, Tabs } from "@/components/sales-ui";
import { EmptyState, PageHeader } from "@/components/ui";
import { can, seesMoney } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { formatMoney, weighted } from "@/lib/money";
import { listCompanyOptions, listCustomFields, listDeals, listSalesPeople, listStages } from "@/lib/sales-data";
import { isUuid, one, type SearchParams } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Pipeline" };

type Query = { status: "open" | "won" | "lost"; view: "board" | "table"; owner?: string; q?: string };

function href(current: Query, change: Partial<Query>): string {
  const next = { ...current, ...change };
  const sp = new URLSearchParams();
  if (next.status !== "open") sp.set("status", next.status);
  if (next.view !== "board" && next.status === "open") sp.set("view", next.view);
  if (next.owner) sp.set("owner", next.owner);
  if (next.q) sp.set("q", next.q);
  const qs = sp.toString();
  return `/sales${qs ? `?${qs}` : ""}`;
}

export default async function PipelinePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireCan("deals");
  const sp = await searchParams;
  const statusParam = one(sp.status);
  const ownerParam = one(sp.owner);
  const query: Query = {
    status: statusParam === "won" || statusParam === "lost" ? statusParam : "open",
    view: one(sp.view) === "table" ? "table" : "board",
    owner: isUuid(ownerParam) ? ownerParam : undefined,
    q: one(sp.q),
  };

  const [stages, deals, people, companies, defs, ws, { today }] = await Promise.all([
    listStages(user),
    listDeals(user, { status: query.status, ownerId: query.owner, q: query.q }),
    listSalesPeople(user),
    listCompanyOptions(user),
    listCustomFields(user, { entity: "deal" }),
    getWorkspace(),
    getToday(),
  ]);
  const currency = ws?.currency ?? "USD";
  const money = seesMoney(user, "deals");
  const total = deals.reduce((sum, d) => sum + (d.amount ?? 0), 0);
  const forecast = deals.reduce((sum, d) => sum + weighted(d.amount ?? 0, d.probability), 0);
  const filtered = Boolean(query.owner || query.q);
  const noNextStep = deals.filter((d) => !d.nextDue).length;

  return (
    <>
      <PageHeader
        title="Pipeline"
        description="Every open deal by stage. Drag a card to move it, or open it to log calls, plan follow-ups and close it."
      >
        {can(user, "deals", "export") ? (
          <a href="/sales/export/deals" className="btn btn-ghost" download>
            <Download size={15} aria-hidden />
            Export CSV
          </a>
        ) : null}
      </PageHeader>

      <Tabs
        items={[
          { href: href(query, { status: "open" }), label: "Open", active: query.status === "open" },
          { href: href(query, { status: "won" }), label: "Won", active: query.status === "won" },
          { href: href(query, { status: "lost" }), label: "Lost", active: query.status === "lost" },
        ]}
      />

      {query.status === "open" ? (
        <StatRow>
          <Stat value={deals.length} label={deals.length === 1 ? "open deal" : "open deals"} />
          {money ? <Stat value={formatMoney(total, currency)} label="total value" /> : null}
          {money ? <Stat value={formatMoney(forecast, currency)} label="weighted forecast" /> : null}
          <Stat value={noNextStep} label="with no next step" tone={noNextStep > 0 ? "danger" : undefined} />
        </StatRow>
      ) : (
        <StatRow>
          <Stat value={deals.length} label={`${query.status} ${deals.length === 1 ? "deal" : "deals"}`} />
          {money ? <Stat value={formatMoney(total, currency)} label="total value" /> : null}
        </StatRow>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Form action="/sales" className="flex flex-wrap items-center gap-2">
          {query.status !== "open" ? <input type="hidden" name="status" value={query.status} /> : null}
          {query.view === "table" && query.status === "open" ? <input type="hidden" name="view" value="table" /> : null}
          <select name="owner" aria-label="Owner" className="select h-8 w-auto" defaultValue={query.owner ?? ""} key={query.owner ?? "all"}>
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            name="q"
            type="search"
            aria-label="Find a deal"
            placeholder="Find a deal or company"
            defaultValue={query.q ?? ""}
            key={query.q ?? ""}
            className="input h-8 w-56"
          />
          <button type="submit" className="btn btn-secondary btn-sm">
            Apply
          </button>
          {filtered ? (
            <Link href={href(query, { owner: undefined, q: undefined })} className="btn btn-ghost btn-sm">
              Clear
            </Link>
          ) : null}
        </Form>
        {query.status === "open" ? (
          <div className="ml-auto flex gap-1" role="group" aria-label="Layout">
            <Link
              href={href(query, { view: "board" })}
              aria-current={query.view === "board" ? "true" : undefined}
              className={`btn btn-sm ${query.view === "board" ? "btn-secondary" : "btn-ghost"}`}
            >
              Board
            </Link>
            <Link
              href={href(query, { view: "table" })}
              aria-current={query.view === "table" ? "true" : undefined}
              className={`btn btn-sm ${query.view === "table" ? "btn-secondary" : "btn-ghost"}`}
            >
              Table
            </Link>
          </div>
        ) : null}
      </div>

      {query.status === "open" && can(user, "deals", "create") ? (
        <details className="mb-5 rounded-xl border border-line-strong" open={deals.length === 0 && !filtered}>
          <summary className="cursor-pointer px-4 py-3 font-bold text-ink">New deal</summary>
          <div className="max-w-2xl border-t border-line px-4 py-4">
            <DealCreateForm stages={stages} companies={companies} people={people} me={user.id} defs={defs} currency={currency} />
          </div>
        </details>
      ) : null}

      {deals.length === 0 ? (
        <EmptyState title={filtered ? "No deals match" : query.status === "open" ? "No open deals" : `No ${query.status} deals yet`}>
          {filtered
            ? "Clear the filters to see every deal."
            : query.status === "open"
              ? "Add the first deal above, or convert a lead from the leads inbox."
              : "Deals appear here once they are closed from their page."}
        </EmptyState>
      ) : query.status === "open" && query.view === "board" ? (
        <PipelineBoard
          stages={stages}
          deals={deals.map((d) => ({
            id: d.id,
            number: d.number,
            title: d.title,
            amount: d.amount,
            stageId: d.stageId,
            position: d.position,
            expectedCloseDate: d.expectedCloseDate,
            clientName: d.clientName,
            ownerId: d.ownerId,
            ownerName: d.ownerName,
            nextDue: d.nextDue,
          }))}
          currency={currency}
          today={today}
          money={money}
          canMove={can(user, "deals", "edit")}
        />
      ) : (
        <DealTable deals={deals} currency={currency} today={today} />
      )}
    </>
  );
}
