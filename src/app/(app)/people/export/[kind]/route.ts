import { can } from "@/lib/access";
import { audit } from "@/lib/audit";
import { getCurrentUser, isReady } from "@/lib/auth";
import { toCsv, type CsvCell } from "@/lib/csv";
import { EMPLOYMENT_LABEL, LEAVE_STATUS_LABEL, pickYear } from "@/lib/people";
import { listDirectory, listLeave } from "@/lib/people-data";
import { getToday } from "@/lib/workspace";

/** CSV downloads of the team list and one year of leave (?year=, this year by default). People access only. Pay and private contact details are left out. */
export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const user = await getCurrentUser();
  const { kind } = await params;
  const area = kind === "employees" ? "employees" : kind === "leave" ? "leave" : null;
  if (!user || !isReady(user) || !area || !can(user, area, "export")) return new Response("Not found", { status: 404 });
  const { today } = await getToday();

  let rows: CsvCell[][];
  let filename = kind;
  if (kind === "employees") {
    const people = await listDirectory(user, { includeInactive: true });
    rows = [
      ["Name", "Work email", "Job title", "Department", "Employment", "Reports to", "Start date", "Phone", "Active"],
      ...people.map((p) => [p.name, p.email, p.jobTitle, p.department, EMPLOYMENT_LABEL[p.employmentType ?? "full_time"], p.managerName, p.startDate, p.phone, p.isActive]),
    ];
  } else if (kind === "leave") {
    const year = pickYear(new URL(request.url).searchParams.get("year"), Number(today.slice(0, 4)));
    const leave = await listLeave(user, "all", year);
    filename = `leave-${year}`;
    rows = [
      ["Who", "Kind", "First day", "Last day", "Working days", "Status", "Decided by", "Note"],
      ...leave.map((l) => [l.userName, l.typeName, l.startDate, l.endDate, l.halfDays / 2, LEAVE_STATUS_LABEL[l.status], l.deciderName, l.reason]),
    ];
  } else {
    return new Response("Not found", { status: 404 });
  }

  await audit({ actorId: user.id, action: `${kind}.export`, entityType: kind === "leave" ? "leave" : "employee", entityId: "export", summary: `exported ${rows.length - 1} ${kind} rows to a file` });
  return new Response(`﻿${toCsv(rows)}`, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}.csv"`, "Cache-Control": "no-store" },
  });
}
