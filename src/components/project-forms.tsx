"use client";

import { useState } from "react";
import {
  addListAction,
  addStatusAction,
  createClientAction,
  createProjectAction,
  updateClientAction,
  updateProjectAction,
  updateStatusAction,
} from "@/actions/projects";
import { addTasksFromTemplateAction } from "@/actions/templates";
import type { ProjectStatus, StatusCategory } from "@/db/schema";
import { ActionForm } from "./forms";
import { PROJECT_STATUS_LABEL } from "./ui";

type ClientOption = { id: string; name: string };

/** WEB from "Website redesign", MDS from "Maple Dental Studio": a starting point the person can change. */
function suggestKey(name: string): string {
  const words = name
    .toUpperCase()
    .replace(/[^A-Z\s]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0].slice(0, 3);
  return words
    .slice(0, 4)
    .map((w) => w[0])
    .join("");
}

export type TemplateOption = { id: string; name: string; count?: number; roles?: string[]; qaRequired?: boolean; automations?: { key: string; name: string }[] };

export function ProjectCreateForm({
  clients,
  defaultClientId,
  templates = [],
  staff = [],
  folders = [],
  today = "",
}: {
  clients: ClientOption[];
  defaultClientId?: string;
  templates?: TemplateOption[];
  staff?: { id: string; name: string }[];
  folders?: { id: string; name: string }[];
  today?: string;
}) {
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const template = templates.find((t) => t.id === templateId);

  return (
    <ActionForm
      action={createProjectAction}
      submitLabel="Create project"
      pendingLabel="Creating…"
      className="space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        <div>
          <label className="label" htmlFor="project-name">
            Project name
          </label>
          <input
            id="project-name"
            name="name"
            required
            maxLength={120}
            className="input"
            placeholder="Website redesign"
            onChange={(e) => {
              if (!keyEdited) setKey(suggestKey(e.target.value));
            }}
          />
        </div>
        <div>
          <label className="label" htmlFor="project-key">
            Key
          </label>
          <input
            id="project-key"
            name="key"
            required
            maxLength={6}
            className="input uppercase"
            value={key}
            onChange={(e) => {
              setKeyEdited(true);
              setKey(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""));
            }}
            aria-describedby="project-key-hint"
          />
        </div>
      </div>
      <p id="project-key-hint" className="hint -mt-2">
        The key prefixes task numbers, for example WEB-12. It cannot be changed later.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="project-client">
            Client
          </label>
          <select id="project-client" name="clientId" className="select" defaultValue={defaultClientId ?? ""}>
            <option value="">Internal project, no client</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="project-due">
            Due date
          </label>
          <input id="project-due" name="dueDate" type="date" className="input" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="project-description">
          Description
        </label>
        <textarea id="project-description" name="description" className="textarea" maxLength={5000} />
      </div>
      {folders.length > 0 ? (
        <div className="max-w-sm">
          <label className="label" htmlFor="project-folder">
            Folder
          </label>
          <select id="project-folder" name="folderId" className="select" defaultValue="">
            <option value="">No folder</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {templates.length > 0 ? (
        <fieldset className="rounded-xl border border-line p-4" data-template-setup>
          <legend className="px-1 font-bold text-ink">Template</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="project-template">
                Start from a template
              </label>
              <select id="project-template" name="templateId" className="select" value={templateId} onChange={(e) => setTemplateId(e.target.value)} aria-describedby="project-template-hint">
                <option value="">No template: an empty project</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="project-start">
                Start date
              </label>
              <input id="project-start" name="startDate" type="date" className="input" defaultValue={today} />
            </div>
          </div>
          <p id="project-template-hint" className="hint">
            {template
              ? `Adds ${template.count ?? 0} task${template.count === 1 ? "" : "s"} with dates counted from the start date${template.qaRequired ? ", and turns on QA for the project" : ""}.`
              : "A template adds its lists and tasks, with dates counted from the start date."}
          </p>
          {template && (template.roles ?? []).length > 0 ? (
            <div className="mt-4">
              <p className="label">Team</p>
              <p className="hint mb-2">Choose who fills each role. Their tasks are assigned to them; a role left empty leaves its tasks unassigned.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {(template.roles ?? []).map((role, index) => (
                  <label key={`${template.id}-${role}`} className="block">
                    <span className="label">{role}</span>
                    <select name={`team.${index}`} className="select" defaultValue="">
                      <option value="">Nobody yet</option>
                      {staff.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
          {template && (template.automations ?? []).length > 0 ? (
            <div className="mt-4">
              <p className="label">Automations that go with this work</p>
              {(template.automations ?? []).map((a) => (
                <label key={a.key} className="mt-1 flex items-center gap-2">
                  <input type="checkbox" name="automation" value={a.key} />
                  <span>Switch on &ldquo;{a.name}&rdquo; (it applies to every project)</span>
                </label>
              ))}
            </div>
          ) : null}
        </fieldset>
      ) : null}
    </ActionForm>
  );
}

/** Adds the tasks of a task list template to this project. */
export function TasksFromTemplateForm({ projectId, templates }: { projectId: string; templates: { id: string; name: string; count: number }[] }) {
  return (
    <ActionForm action={addTasksFromTemplateAction.bind(null, projectId)} submitLabel="Add these tasks" pendingLabel="Adding…" className="flex flex-wrap items-end gap-3" submitClassName="btn btn-secondary">
      <div className="min-w-[14rem] flex-1">
        <label className="label" htmlFor="tft-template">
          Task list template
        </label>
        <select id="tft-template" name="templateId" className="select" defaultValue="">
          <option value="" disabled>
            Choose a template…
          </option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.count} {t.count === 1 ? "task" : "tasks"})
            </option>
          ))}
        </select>
      </div>
    </ActionForm>
  );
}

export function ProjectSettingsForm({
  project,
  clients,
  staff,
}: {
  project: {
    id: string;
    name: string;
    description: string;
    status: ProjectStatus;
    clientId: string | null;
    startDate: string | null;
    dueDate: string | null;
    budgetMinutes: number | null;
    clientVisible: boolean;
    leadId: string | null;
  };
  clients: ClientOption[];
  staff: { id: string; name: string }[];
}) {
  return (
    <ActionForm action={updateProjectAction} submitLabel="Save project" className="space-y-4">
      <input type="hidden" name="id" value={project.id} />
      <div>
        <label className="label" htmlFor="ps-name">
          Project name
        </label>
        <input id="ps-name" name="name" defaultValue={project.name} required maxLength={120} className="input" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="ps-status">
            Status
          </label>
          <select id="ps-status" name="status" defaultValue={project.status} className="select">
            {(Object.keys(PROJECT_STATUS_LABEL) as ProjectStatus[]).map((s) => (
              <option key={s} value={s}>
                {PROJECT_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="ps-client">
            Client
          </label>
          <select id="ps-client" name="clientId" defaultValue={project.clientId ?? ""} className="select">
            <option value="">Internal project, no client</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="ps-lead">
            Project lead
          </label>
          <select id="ps-lead" name="leadId" defaultValue={project.leadId ?? ""} className="select" aria-describedby="ps-lead-hint">
            <option value="">Nobody yet</option>
            {staff.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
          <p id="ps-lead-hint" className="hint">
            Automations can notify or assign the project lead.
          </p>
        </div>
        <div>
          <label className="label" htmlFor="ps-start">
            Start date
          </label>
          <input id="ps-start" name="startDate" type="date" defaultValue={project.startDate ?? ""} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="ps-due">
            Due date
          </label>
          <input id="ps-due" name="dueDate" type="date" defaultValue={project.dueDate ?? ""} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="ps-budget">
            Time budget, in hours
          </label>
          <input
            id="ps-budget"
            name="budgetHours"
            inputMode="decimal"
            defaultValue={project.budgetMinutes ? String(project.budgetMinutes / 60) : ""}
            placeholder="No budget"
            className="input"
          />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="ps-description">
          Description
        </label>
        <textarea
          id="ps-description"
          name="description"
          defaultValue={project.description}
          className="textarea"
          maxLength={5000}
        />
      </div>
      <label className="flex items-start gap-2.5 rounded-lg border border-line p-3">
        <input type="checkbox" name="clientVisible" defaultChecked={project.clientVisible} className="checkbox mt-0.5" />
        <span>
          <span className="font-semibold text-ink">Share with the client portal</span>
          <span className="hint block">
            Client users see the project name, dates, progress and every task marked visible to the client. They never
            see descriptions, comments, time or team members.
          </span>
        </span>
      </label>
    </ActionForm>
  );
}

const CATEGORY_LABEL: Record<StatusCategory, string> = {
  todo: "Not started",
  in_progress: "In progress",
  done: "Done",
};

function StatusFields({
  defaults,
}: {
  defaults?: { name: string; category: StatusCategory; color: string };
}) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-36 flex-1">
        <span className="label">Name</span>
        <input name="name" defaultValue={defaults?.name} required maxLength={40} className="input h-8" />
      </label>
      <label className="w-36">
        <span className="label">Counts as</span>
        <select name="category" defaultValue={defaults?.category ?? "in_progress"} className="select h-8">
          {(Object.keys(CATEGORY_LABEL) as StatusCategory[]).map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="label">Colour</span>
        <input
          name="color"
          type="color"
          defaultValue={defaults?.color ?? "#2F7DE1"}
          className="h-8 w-12 cursor-pointer rounded-md border border-line-strong bg-surface p-0.5"
        />
      </label>
    </div>
  );
}

export function StatusEditForm({
  status,
}: {
  status: { id: string; name: string; category: StatusCategory; color: string };
}) {
  return (
    <ActionForm
      action={updateStatusAction}
      submitLabel="Save"
      submitClassName="btn btn-secondary btn-sm"
      className="space-y-2"
    >
      <input type="hidden" name="id" value={status.id} />
      <StatusFields defaults={status} />
    </ActionForm>
  );
}

export function StatusAddForm({ projectId }: { projectId: string }) {
  return (
    <ActionForm
      action={addStatusAction}
      submitLabel="Add status"
      submitClassName="btn btn-secondary btn-sm"
      className="space-y-2"
      resetOnSuccess
    >
      <input type="hidden" name="projectId" value={projectId} />
      <StatusFields />
    </ActionForm>
  );
}

export function ListAddForm({ projectId }: { projectId: string }) {
  return (
    <ActionForm
      action={addListAction}
      submitLabel="Add list"
      submitClassName="btn btn-secondary btn-sm"
      className="space-y-2"
      resetOnSuccess
    >
      <input type="hidden" name="projectId" value={projectId} />
      <label className="block max-w-xs">
        <span className="label">List name</span>
        <input name="name" required maxLength={60} className="input h-8" placeholder="Design, Development, Launch" />
      </label>
    </ActionForm>
  );
}

type ClientFields = {
  id: string;
  name: string;
  contactName: string;
  contactEmail: string;
  phone: string;
  website: string;
  notes: string;
};

export function ClientForm({ client }: { client?: ClientFields }) {
  return (
    <ActionForm
      action={client ? updateClientAction : createClientAction}
      submitLabel={client ? "Save client" : "Add client"}
      className="space-y-4"
    >
      {client ? <input type="hidden" name="id" value={client.id} /> : null}
      <div>
        <label className="label" htmlFor="client-name">
          Client name
        </label>
        <input
          id="client-name"
          name="name"
          defaultValue={client?.name}
          required
          maxLength={120}
          className="input"
          placeholder="Maple Dental Studio"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="client-contact">
            Main contact
          </label>
          <input id="client-contact" name="contactName" defaultValue={client?.contactName} maxLength={120} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="client-email">
            Contact email
          </label>
          <input
            id="client-email"
            name="contactEmail"
            type="email"
            defaultValue={client?.contactEmail}
            maxLength={200}
            className="input"
          />
        </div>
        <div>
          <label className="label" htmlFor="client-phone">
            Phone
          </label>
          <input id="client-phone" name="phone" defaultValue={client?.phone} maxLength={40} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="client-website">
            Website
          </label>
          <input id="client-website" name="website" defaultValue={client?.website} maxLength={200} className="input" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="client-notes">
          Notes
        </label>
        <textarea id="client-notes" name="notes" defaultValue={client?.notes} maxLength={5000} className="textarea" />
      </div>
    </ActionForm>
  );
}
