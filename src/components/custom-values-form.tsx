"use client";

import { saveCustomValuesAction } from "@/actions/custom-fields";
import type { CustomValues } from "@/db/schema";
import type { CustomFieldDef } from "@/lib/custom-fields";
import { CustomFieldInputs } from "./custom-field-inputs";
import { ActionForm } from "./forms";

export function CustomValuesForm({
  entity,
  recordId,
  defs,
  values,
  people,
  files,
}: {
  entity: string;
  recordId: string;
  defs: CustomFieldDef[];
  values: CustomValues;
  people: { id: string; name: string }[];
  files: string[];
}) {
  return (
    <ActionForm action={saveCustomValuesAction.bind(null, entity, recordId)} submitLabel="Save" className="space-y-4" submitClassName="btn btn-primary btn-sm">
      <CustomFieldInputs defs={defs} values={values} people={people} files={files} />
    </ActionForm>
  );
}
