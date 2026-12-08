"use client";

import { useId } from "react";
import type { CustomValues } from "@/db/schema";
import { customFieldName, customInputValue, type CustomFieldDef } from "@/lib/custom-fields";

type Option = { id: string; name: string };

/**
 * Inputs for the custom fields an admin has added to a kind of record. A
 * multi-select posts one value per ticked box under the same name; the
 * server joins them. `people` feeds person fields and `files` (the record's
 * own attachments, by name) feeds file fields.
 */
export function CustomFieldInputs({ defs, values, people = [], files = [] }: { defs: CustomFieldDef[]; values?: CustomValues; people?: Option[]; files?: string[] }) {
  const prefix = useId();
  if (defs.length === 0) return null;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {defs.map((def) => {
        const id = `${prefix}-${def.id}`;
        const name = customFieldName(def.id);
        const value = values?.[def.id];
        const text = customInputValue(def, value);
        if (def.type === "checkbox") {
          return (
            <label key={def.id} className="flex items-center gap-2 self-end pb-2 font-semibold text-ink">
              <input type="checkbox" name={name} defaultChecked={value === true} className="checkbox" />
              {def.label}
            </label>
          );
        }
        if (def.type === "multi_select") {
          const picked = Array.isArray(value) ? value : [];
          return (
            <fieldset key={def.id} className="sm:col-span-2">
              <legend className="label">{def.label}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-1.5">
                {def.options.map((option) => (
                  <label key={option} className="inline-flex items-center gap-1.5">
                    <input type="checkbox" name={name} value={option} defaultChecked={picked.includes(option)} className="checkbox" />
                    {option}
                  </label>
                ))}
              </div>
            </fieldset>
          );
        }
        const choices: { value: string; label: string }[] | null =
          def.type === "select"
            ? def.options.map((o) => ({ value: o, label: o }))
            : def.type === "person"
              ? people.map((p) => ({ value: p.id, label: p.name }))
              : def.type === "file"
                ? files.map((f) => ({ value: f, label: f }))
                : null;
        return (
          <div key={def.id}>
            <label className="label" htmlFor={id}>
              {def.label}
            </label>
            {choices ? (
              <select id={id} name={name} className="select" defaultValue={choices.some((c) => c.value === text) ? text : ""}>
                <option value="">{def.type === "file" && files.length === 0 ? "Attach a file to this record first" : "Not set"}</option>
                {choices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={id}
                name={name}
                className="input"
                type={def.type === "date" ? "date" : def.type === "url" ? "url" : "text"}
                inputMode={def.type === "number" || def.type === "money" ? "decimal" : undefined}
                maxLength={500}
                defaultValue={text}
                placeholder={def.type === "url" ? "https://" : def.type === "money" ? "0.00" : undefined}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
