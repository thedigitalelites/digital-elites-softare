import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { WorkloadGrid } from "@/components/workload-grid";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { addDays, isIsoDate, startOfWeek } from "@/lib/format";
import { getWorkload } from "@/lib/project-data";
import { one, type SearchParams } from "@/lib/urls";
import { getToday } from "@/lib/workspace";

export const metadata: Metadata = { title: "Workload" };

const WEEKS = 6;

export default async function WorkloadPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireCan("projects");
  const sp = await searchParams;
  const { today, weekStartsOn } = await getToday();
  const from = one(sp.from);
  const first = startOfWeek(isIsoDate(from) ? from : today, weekStartsOn);
  const weekStarts = Array.from({ length: WEEKS }, (_, i) => addDays(first, i * 7));
  const workload = await getWorkload(user, weekStarts);

  return (
    <>
      <PageHeader title="Workload" description="Estimated hours due each week against what each person can take on. A task counts in the week it is due; overdue tasks count in the first week shown.">
        <Link href={`/workload?from=${addDays(first, -7 * WEEKS)}`} className="btn btn-ghost">
          Earlier
        </Link>
        <Link href="/workload" className="btn btn-ghost">
          This week
        </Link>
        <Link href={`/workload?from=${addDays(first, 7 * WEEKS)}`} className="btn btn-ghost">
          Later
        </Link>
      </PageHeader>
      <WorkloadGrid
        rows={workload.rows}
        weekStarts={weekStarts}
        today={today}
        canEdit={can(user, "projects", "edit")}
        canSetCapacity={can(user, "projects", "delete")}
        undated={workload.undated}
        unestimated={workload.unestimated}
      />
    </>
  );
}
