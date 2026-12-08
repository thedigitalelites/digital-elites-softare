"use client";

import { Download, Eye, FileText, Upload, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import { deleteFileAction } from "@/actions/files";
import { formatBytes, previewKind } from "@/lib/files";
import { ConfirmButton } from "./forms";

type Item = { id: string; name: string; version: number; size: number; contentType: string; uploadedByName: string | null; when: string };
export type AttachmentGroup = Item & { older: Item[] };
type Progress = { name: string; percent: number; error?: string };

/**
 * The files on a record: drop or choose files to add them, open or download
 * each one, and see earlier versions. Each file is sent on its own with its
 * progress shown; the list refreshes as uploads finish.
 */
export function AttachmentsPanel({
  entity,
  entityId,
  groups,
  canEdit,
  maxMb,
}: {
  entity: string;
  entityId: string;
  groups: AttachmentGroup[];
  canEdit: boolean;
  maxMb: number;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [uploads, setUploads] = useState<Progress[]>([]);
  const [preview, setPreview] = useState<Item | null>(null);

  function send(file: File): Promise<void> {
    return new Promise((resolve) => {
      const update = (patch: Partial<Progress>) => setUploads((list) => list.map((u) => (u.name === file.name ? { ...u, ...patch } : u)));
      if (file.size > maxMb * 1024 * 1024) {
        update({ error: `Larger than the ${maxMb} MB limit.` });
        return resolve();
      }
      const request = new XMLHttpRequest();
      request.open("POST", `/api/files/upload?entity=${encodeURIComponent(entity)}&id=${encodeURIComponent(entityId)}&name=${encodeURIComponent(file.name)}`);
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) update({ percent: Math.round((event.loaded / event.total) * 100) });
      };
      request.onload = () => {
        if (request.status === 201) {
          setUploads((list) => list.filter((u) => u.name !== file.name));
        } else {
          let message = "The upload failed.";
          try {
            message = JSON.parse(request.responseText).error ?? message;
          } catch {
            /* keep the general message */
          }
          update({ error: message });
        }
        resolve();
      };
      request.onerror = () => {
        update({ error: "The connection dropped. Try again." });
        resolve();
      };
      request.send(file);
    });
  }

  async function add(list: FileList | null) {
    const chosen = [...(list ?? [])];
    if (chosen.length === 0) return;
    setUploads((current) => [...current.filter((u) => !chosen.some((f) => f.name === u.name)), ...chosen.map((f) => ({ name: f.name, percent: 0 }))]);
    // One at a time: two versions of the same name keep their order, and a slow link is not split.
    for (const file of chosen) await send(file);
    if (input.current) input.current.value = "";
    router.refresh();
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    if (canEdit) void add(event.dataTransfer.files);
  }

  const row = (item: Item, older: boolean) => {
    const kind = previewKind(item.contentType);
    return (
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <FileText size={16} className="shrink-0 text-muted" aria-hidden />
        <a href={`/api/files/${item.id}`} target="_blank" rel="noreferrer" className={`min-w-0 break-all hover:underline ${older ? "text-body" : "font-semibold text-ink"}`}>
          {item.name}
        </a>
        {item.version > 1 || older ? <span className="chip tabular">v{item.version}</span> : null}
        <span className="tabular text-[0.9rem] text-muted">
          {formatBytes(item.size)}, {item.uploadedByName ?? "someone who has left"}, {item.when}
        </span>
        <span className="ml-auto flex items-center gap-1">
          {kind === "image" ? (
            <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setPreview(item)} aria-label={`Preview ${item.name}`}>
              <Eye size={15} aria-hidden />
              Preview
            </button>
          ) : null}
          <a href={`/api/files/${item.id}?download=1`} className="btn btn-ghost btn-sm px-2" aria-label={`Download ${item.name}${older ? ` version ${item.version}` : ""}`}>
            <Download size={15} aria-hidden />
            Download
          </a>
          {canEdit ? <ConfirmButton action={deleteFileAction.bind(null, item.id)} label="Remove" confirmLabel="Confirm remove" className="btn btn-ghost btn-sm px-2 text-danger" /> : null}
        </span>
      </span>
    );
  };

  return (
    <div
      data-attachments={entity}
      onDragOver={(event) => {
        if (!canEdit) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={`rounded-xl border p-3 transition-colors ${over ? "border-brand bg-brand-soft" : "border-line-strong"}`}
    >
      {groups.length === 0 && uploads.length === 0 ? <p className="mb-2 text-muted">No files yet.</p> : null}
      {groups.length > 0 ? (
        <ul className="mb-3 divide-y divide-line">
          {groups.map((group) => (
            <li key={group.id} className="py-2">
              {row(group, false)}
              {group.older.length > 0 ? (
                <details className="ml-7 mt-1">
                  <summary className="cursor-pointer text-[0.9rem] font-semibold text-muted">
                    {group.older.length} earlier {group.older.length === 1 ? "version" : "versions"}
                  </summary>
                  <ul className="mt-1 space-y-1">
                    {group.older.map((item) => (
                      <li key={item.id}>{row(item, true)}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {uploads.length > 0 ? (
        <ul className="mb-3 space-y-1.5" aria-live="polite">
          {uploads.map((upload) => (
            <li key={upload.name} className="flex flex-wrap items-center gap-3">
              <span className="min-w-0 break-all text-body">{upload.name}</span>
              {upload.error ? (
                <>
                  <span role="alert" className="text-danger">
                    {upload.error}
                  </span>
                  <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setUploads((list) => list.filter((u) => u.name !== upload.name))}>
                    Dismiss
                  </button>
                </>
              ) : (
                <span className="tabular text-muted">Uploading, {upload.percent}%</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => input.current?.click()}>
            <Upload size={15} aria-hidden />
            Add files
          </button>
          <input ref={input} type="file" multiple className="sr-only" aria-label="Choose files to attach" onChange={(event) => void add(event.target.files)} />
          <span className="text-[0.9rem] text-muted">or drop them here. Up to {maxMb} MB each. Adding a file with the same name keeps the earlier version.</span>
        </div>
      ) : null}

      {preview ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview of ${preview.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6"
          onClick={() => setPreview(null)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setPreview(null);
          }}
        >
          <div className="max-h-full max-w-5xl overflow-auto rounded-xl bg-surface p-3" onClick={(event) => event.stopPropagation()}>
            <div className="mb-2 flex items-center gap-3">
              <span className="min-w-0 flex-1 break-all font-semibold text-ink">{preview.name}</span>
              <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setPreview(null)} autoFocus>
                <X size={15} aria-hidden />
                Close
              </button>
            </div>
            {/* The address checks the viewer's access and then redirects to a short-lived signed link. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/files/${preview.id}`} alt={preview.name} className="max-h-[75vh] max-w-full" />
          </div>
        </div>
      ) : null}
    </div>
  );
}
