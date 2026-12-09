import { ExternalLink } from "lucide-react";
import { setDriveLinkAction } from "@/actions/files";
import type { SessionUser } from "@/lib/auth";
import { canAccessFiles, listFiles } from "@/lib/files-data";
import { DEFAULT_MAX_UPLOAD_MB, type FileEntity } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { fileStore } from "@/lib/storage";
import { getToday, getWorkspace } from "@/lib/workspace";
import { AttachmentsPanel } from "./attachments-panel";
import { ActionForm } from "./forms";

/**
 * The files attached to a record. Shows nothing at all when the viewer's role
 * may not see the record; adding and removing need permission to edit it.
 */
export async function Attachments({ user, entity, entityId }: { user: SessionUser; entity: FileEntity; entityId: string }) {
  const [canView, canEdit, groups, ws, { today }] = await Promise.all([
    canAccessFiles(user, entity, entityId, "view"),
    canAccessFiles(user, entity, entityId, "edit"),
    listFiles(user, entity, entityId),
    getWorkspace(),
    getToday(),
  ]);
  if (!canView) return null;
  const storage = fileStore();
  if (!storage.ready) {
    return <p className="rounded-xl border border-line-strong p-3 text-muted">Files cannot be attached yet: file storage is not set up on the server.</p>;
  }
  const stamp = (d: Date) => formatDate(d.toISOString().slice(0, 10), today);
  return (
    <AttachmentsPanel
      entity={entity}
      entityId={entityId}
      canEdit={canEdit}
      maxMb={ws?.maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB}
      groups={groups.map((g) => ({
        id: g.id,
        name: g.name,
        version: g.version,
        size: g.size,
        contentType: g.contentType,
        uploadedByName: g.uploadedByName,
        when: stamp(g.createdAt),
        older: g.older.map((o) => ({ id: o.id, name: o.name, version: o.version, size: o.size, contentType: o.contentType, uploadedByName: o.uploadedByName, when: stamp(o.createdAt) })),
      }))}
    />
  );
}

/** The optional Google Drive folder of a client or project: a button to open it, and a field to set it. */
export function DriveLink({ kind, id, url, canEdit }: { kind: "client" | "project"; id: string; url: string; canEdit: boolean }) {
  return (
    <div className="mt-3 flex flex-wrap items-start gap-3">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
          <ExternalLink size={15} aria-hidden />
          Open the Google Drive folder
        </a>
      ) : null}
      {canEdit ? (
        <details className="min-w-0 flex-1">
          <summary className="cursor-pointer py-1 text-[0.92rem] font-semibold text-muted">{url ? "Change the Drive link" : "Link a Google Drive folder"}</summary>
          <ActionForm action={setDriveLinkAction} submitLabel="Save link" submitClassName="btn btn-secondary btn-sm" className="mt-2 max-w-xl space-y-2">
            <input type="hidden" name="kind" value={kind} />
            <input type="hidden" name="id" value={id} />
            <input name="driveUrl" type="url" className="input h-8" defaultValue={url} placeholder="https://drive.google.com/drive/folders/…" aria-label="Google Drive folder address" />
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}
