import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { setUserActiveAction } from "@/actions/admin";
import { setClientArchivedAction } from "@/actions/projects";
import { PortalUserForm, ResetPasswordForm } from "@/components/admin-forms";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { ClientForm, ProjectCreateForm } from "@/components/project-forms";
import { DueDate, PageHeader, Progress, ProjectStatusPill } from "@/components/ui";
import { isAdmin } from "@/lib/access";
import { requireStaff } from "@/lib/auth";
import { getClient, listProjects } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { isUuid } from "@/lib/urls";
import { getToday } from "@/lib/workspace";

export const metadata: Metadata = { title: "Client" };

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const found = await getClient(id);
  if (!found) notFound();
  const { client, portalUsers } = found;
  const [projects, { today }] = await Promise.all([listProjects(user, { clientId: id, includeArchived: true }), getToday()]);
  const admin = isAdmin(user.role);

  return (
    <div className="max-w-4xl">
      <p className="mb-2">
        <Link href="/clients" className="link">
          All clients
        </Link>
      </p>
      <PageHeader title={client.name} description={client.archivedAt ? "This client is archived." : undefined} />

      <section className="mb-10" aria-labelledby="client-projects">
        <h2 id="client-projects" className="section-title mb-3">
          Projects
        </h2>
        {projects.length > 0 ? (
          <div className="mb-4 overflow-x-auto">
            <table className="table min-w-[36rem]">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Status</th>
                  <th>Tasks done</th>
                  <th>Due</th>
                  <th>Portal</th>
                </tr>
              </thead>
              <tbody>
                {projects.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <Link href={`/projects/${p.id}`} className="font-bold text-ink hover:underline">
                        {p.name}
                      </Link>
                      {p.archivedAt ? <span className="chip ml-2">Archived</span> : null}
                    </td>
                    <td>
                      <ProjectStatusPill status={p.status} />
                    </td>
                    <td>
                      <Progress done={p.done} total={p.total} label="tasks done" />
                    </td>
                    <td>
                      <DueDate date={p.dueDate} today={today} done={p.status === "completed"} />
                    </td>
                    <td>{p.clientVisible ? "Shared" : <span className="text-faint">Not shared</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mb-4 text-muted">No projects for this client yet.</p>
        )}
        <details className="rounded-xl border border-line-strong">
          <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Create a project for {client.name}</summary>
          <div className="max-w-2xl border-t border-line px-4 py-4">
            <ProjectCreateForm clients={[{ id: client.id, name: client.name }]} defaultClientId={client.id} />
          </div>
        </details>
      </section>

      <section className="mb-10" aria-labelledby="client-portal">
        <h2 id="client-portal" className="section-title">
          Portal users
        </h2>
        <p className="hint mb-3">
          People at {client.name} who can sign in and follow the projects you share. They see progress and task names,
          never internal comments, time or costs.
        </p>
        {portalUsers.length > 0 ? (
          <ul className="mb-4 divide-y divide-line border-y border-line">
            {portalUsers.map((p) => (
              <li key={p.id} className="py-2.5">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="font-semibold text-ink">{p.name}</span>
                  <span className="text-body">{p.email}</span>
                  <span className="text-muted">
                    {p.isActive ? (p.lastLoginAt ? `Last signed in ${formatDate(p.lastLoginAt.toISOString().slice(0, 10), today)}` : "Has not signed in yet") : "Deactivated"}
                  </span>
                  {admin ? (
                    <span className="ml-auto">
                      {p.isActive ? (
                        <ConfirmButton
                          action={setUserActiveAction.bind(null, p.id, false)}
                          label="Deactivate"
                          confirmLabel="Confirm deactivate"
                          className="btn btn-ghost btn-sm text-danger"
                        />
                      ) : (
                        <ActionButton action={setUserActiveAction.bind(null, p.id, true)}>Reactivate</ActionButton>
                      )}
                    </span>
                  ) : null}
                </div>
                {admin && p.isActive ? (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[0.9rem] font-semibold text-muted">Reset password</summary>
                    <div className="max-w-sm pt-2">
                      <ResetPasswordForm userId={p.id} name={p.name} />
                    </div>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {admin ? (
          client.archivedAt ? null : (
            <div className="rounded-xl border border-line-strong p-4">
              <h3 className="mb-3 font-bold text-ink">Add a portal user</h3>
              <PortalUserForm client={{ id: client.id, name: client.name }} />
            </div>
          )
        ) : (
          <p className="text-muted">Ask an admin to add or remove portal users.</p>
        )}
      </section>

      <section className="mb-10" aria-labelledby="client-details">
        <h2 id="client-details" className="section-title mb-3">
          Details
        </h2>
        <div className="max-w-2xl">
          <ClientForm
            client={{
              id: client.id,
              name: client.name,
              contactName: client.contactName,
              contactEmail: client.contactEmail,
              phone: client.phone,
              website: client.website,
              notes: client.notes,
            }}
          />
        </div>
      </section>

      {admin ? (
        <section aria-labelledby="client-archive" className="max-w-2xl rounded-xl border border-line-strong p-4">
          <h2 id="client-archive" className="section-title">
            {client.archivedAt ? "Restore client" : "Archive client"}
          </h2>
          <p className="hint mb-3">
            {client.archivedAt
              ? "Restoring returns the client to the client list."
              : "Archiving hides the client from lists and pickers. Projects and history are kept."}
          </p>
          {client.archivedAt ? (
            <ActionButton action={setClientArchivedAction.bind(null, id, false)}>Restore client</ActionButton>
          ) : (
            <ConfirmButton action={setClientArchivedAction.bind(null, id, true)} label="Archive client" confirmLabel="Confirm archive" />
          )}
        </section>
      ) : null}
    </div>
  );
}
