import type { Metadata } from "next";
import Link from "next/link";
import { Avatar, EmptyState, PageHeader } from "@/components/ui";
import { can } from "@/lib/access";
import { requireStaff } from "@/lib/auth";
import { EMPLOYMENT_LABEL } from "@/lib/people";
import { listDirectory } from "@/lib/people-data";
import { one, type SearchParams } from "@/lib/urls";

export const metadata: Metadata = { title: "People" };

export default async function PeoplePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireStaff();
  const hr = can(user, "employees");
  const showInactive = hr && one((await searchParams).inactive) === "1";
  const people = await listDirectory(user, { includeInactive: showInactive });

  return (
    <>
      <PageHeader title="People" description="Everyone on the team: what they do, who they report to and how to reach them.">
        <Link href={`/people/${user.id}`} className="btn btn-secondary">
          My record
        </Link>
        {hr ? (
          <>
            <Link href={showInactive ? "/people" : "/people?inactive=1"} className="btn btn-ghost">
              {showInactive ? "Hide people who left" : "Show people who left"}
            </Link>
            {can(user, "leave") ? (
              <Link href="/people/reports" className="btn btn-ghost">
                Reports
              </Link>
            ) : null}
          </>
        ) : null}
      </PageHeader>

      {people.length === 0 ? (
        <EmptyState title="Nobody here yet">Add team members on the Team page.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[52rem]">
            <thead>
              <tr>
                <th>Name</th>
                <th>Job title</th>
                <th>Department</th>
                <th>Employment</th>
                <th>Reports to</th>
                <th>Email</th>
                <th>Phone</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link href={`/people/${p.id}`} className="inline-flex items-center gap-2 font-bold text-ink hover:underline">
                      <Avatar id={p.id} name={p.name} />
                      {p.name}
                    </Link>
                    {p.isActive ? null : <span className="chip ml-2">Left</span>}
                  </td>
                  <td>{p.jobTitle || <span className="text-faint">Not set</span>}</td>
                  <td>{p.department || <span className="text-faint">Not set</span>}</td>
                  <td>{EMPLOYMENT_LABEL[p.employmentType ?? "full_time"]}</td>
                  <td>
                    {p.managerId && p.managerName ? (
                      <Link href={`/people/${p.managerId}`} className="hover:underline">
                        {p.managerName}
                      </Link>
                    ) : (
                      <span className="text-faint">Nobody</span>
                    )}
                  </td>
                  <td>{p.email}</td>
                  <td className="tabular">{p.phone || <span className="text-faint">Not set</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
