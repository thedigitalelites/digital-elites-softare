import type { Metadata } from "next";
import { ActivityTimeline, Tabs } from "@/components/sales-ui";
import { Editable, EmptyState, PageHeader } from "@/components/ui";
import { can } from "@/lib/access";
import { requireAnyCan } from "@/lib/auth";
import { listFollowUps } from "@/lib/sales-data";
import { one, type SearchParams } from "@/lib/urls";
import { getToday } from "@/lib/workspace";

export const metadata: Metadata = { title: "Follow-ups" };

export default async function FollowUpsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireAnyCan([["contacts"], ["deals"]]);
  const everyone = one((await searchParams).who) === "all";
  const [items, { today }] = await Promise.all([listFollowUps(user, everyone ? {} : { ownerId: user.id }), getToday()]);
  const viewer = { id: user.id, admin: can(user, "contacts", "delete") || can(user, "deals", "delete") };
  const groups = [
    { title: "Overdue", items: items.filter((a) => a.dueDate! < today) },
    { title: "Today", items: items.filter((a) => a.dueDate === today) },
    { title: "Coming up", items: items.filter((a) => a.dueDate! > today) },
  ].filter((g) => g.items.length > 0);

  return (
    <div className="max-w-3xl">
      <Editable when={can(user, "contacts", "edit") || can(user, "deals", "edit")}>
      <PageHeader
        title="Follow-ups"
        description="Calls, emails, meetings and to-dos that were given a date and are not done yet. Tick one when it is done."
      />
      <Tabs
        items={[
          { href: "/sales/follow-ups", label: "Mine", active: !everyone },
          { href: "/sales/follow-ups?who=all", label: "Everyone", active: everyone },
        ]}
      />
      {groups.length === 0 ? (
        <EmptyState title="Nothing to follow up">
          Plan the next step from a deal, lead or contact by giving an activity a follow-up date.
        </EmptyState>
      ) : (
        groups.map((group) => (
          <section key={group.title} className="mb-8" aria-label={group.title}>
            <h2 className={`section-title mb-2 ${group.title === "Overdue" ? "text-danger" : ""}`}>
              {group.title}
              <span className="tabular ml-2 font-semibold text-muted">{group.items.length}</span>
            </h2>
            <ActivityTimeline items={group.items} today={today} viewer={viewer} showTarget plain />
          </section>
        ))
      )}
      </Editable>
    </div>
  );
}
