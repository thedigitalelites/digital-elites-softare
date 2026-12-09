import type { CustomFieldEntity, CustomFieldType } from "@/db/schema";
import type { SessionUser } from "@/lib/auth";
import { canUseCustom, fieldDefsFor, peopleForFields, storedCustomValues } from "@/lib/custom-field-data";
import { customValueText } from "@/lib/custom-fields";
import { listFiles } from "@/lib/files-data";
import { isFileEntity } from "@/lib/files";
import { getWorkspace } from "@/lib/workspace";
import { CustomValuesForm } from "./custom-values-form";

/**
 * The custom fields of one record: what is filled in, and a form to change
 * it for people who may edit the record. Shows nothing when the kind of
 * record has no custom fields the viewer may see. Money fields are not
 * loaded at all for viewers who may not see money there.
 */
export async function CustomFieldsCard({
  user,
  entity,
  recordId,
  only,
  title = "Custom fields",
  canEdit,
}: {
  user: SessionUser;
  entity: CustomFieldEntity;
  recordId: string;
  /** Show just these kinds of field. Used where a form elsewhere on the page already covers the rest. */
  only?: CustomFieldType[];
  title?: string;
  /** Narrows editing further, for example on an archived project. Never widens it. */
  canEdit?: boolean;
}) {
  if (!canUseCustom(user, entity)) return null;
  const defs = (await fieldDefsFor(user, entity, recordId)).filter((def) => !only || only.includes(def.type));
  if (defs.length === 0) return null;
  const values = await storedCustomValues(entity, recordId);
  if (values === null) return null;
  const [people, files, ws] = await Promise.all([
    defs.some((d) => d.type === "person") ? peopleForFields() : Promise.resolve([]),
    defs.some((d) => d.type === "file") && isFileEntity(entity) ? listFiles(user, entity, recordId) : Promise.resolve([]),
    getWorkspace(),
  ]);
  const display = { currency: ws?.currency ?? "USD", people: new Map(people.map((p) => [p.id, p.name])), files: new Map(files.map((f) => [f.name, f.name])) };
  const fileId = new Map(files.map((f) => [f.name, f.id]));
  const editable = (canEdit ?? true) && canUseCustom(user, entity, "edit");
  const headingId = `cf-${entity}-${recordId}`;

  return (
    <section aria-labelledby={headingId} data-custom-fields={entity}>
      <h3 id={headingId} className="section-title mb-2">
        {title}
      </h3>
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {defs.map((def) => {
          const value = values[def.id];
          const text = customValueText(def, value, display);
          return (
            <div key={def.id} className="min-w-0">
              <dt className="text-[0.9rem] text-muted">{def.label}</dt>
              <dd className="break-words text-ink">
                {text === "" ? (
                  <span className="text-muted">Not set</span>
                ) : def.type === "url" ? (
                  <a href={text} target="_blank" rel="noreferrer" className="link break-all">
                    {text}
                  </a>
                ) : def.type === "file" && fileId.has(text) ? (
                  <a href={`/api/files/${fileId.get(text)}`} target="_blank" rel="noreferrer" className="link break-all">
                    {text}
                  </a>
                ) : (
                  text
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {editable ? (
        <details className="mt-3">
          <summary className="btn btn-secondary btn-sm w-fit cursor-pointer list-none">Edit {title.toLowerCase()}</summary>
          <div className="mt-3 rounded-lg border border-line p-4">
            <CustomValuesForm entity={entity} recordId={recordId} defs={defs} values={values} people={people} files={files.map((f) => f.name)} />
          </div>
        </details>
      ) : null}
    </section>
  );
}
