import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FinanceSettingsForm } from "@/components/finance-forms";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { documentNumber } from "@/lib/finance";
import { getWorkspace } from "@/lib/workspace";
import { can } from "@/lib/access";

export const metadata: Metadata = { title: "Finance settings" };

export default async function FinanceSettingsPage() {
  const user = await requireCan("settings");
  const ws = await getWorkspace();
  if (!ws) notFound();
  return (
    <div className="max-w-4xl">
      {can(user, "settings", "edit") ? null : <ViewOnlyNote what="these settings" />}
      <Editable when={can(user, "settings", "edit")}>
      <PageHeader
        title="Finance settings"
        description="Your business details as they appear on quotes and invoices, and the defaults new documents start with."
      />
      <FinanceSettingsForm
        settings={{
          legalName: ws.legalName,
          address: ws.address,
          taxId: ws.taxId,
          taxLabel: ws.taxLabel,
          defaultTaxBp: ws.defaultTaxBp,
          paymentTermsDays: ws.paymentTermsDays,
          invoicePrefix: ws.invoicePrefix,
          quotePrefix: ws.quotePrefix,
          invoiceFooter: ws.invoiceFooter,
          defaultHourlyRate: ws.defaultHourlyRate,
          currency: ws.currency,
        }}
      />
      <div className="mt-10 space-y-2 border-t border-line pt-6 text-body">
        <p>
          The next invoice will be numbered <span className="tabular font-semibold text-ink">{documentNumber(ws.invoicePrefix, ws.invoiceSeq + 1)}</span>.
          Numbers are given out in order when an invoice is issued and are never reused, so a voided invoice keeps its number.
        </p>
        <p>
          The currency and logo are in{" "}
          <Link href="/admin/settings" className="link">
            Settings
          </Link>
          . Who works with invoices is decided by each person&apos;s role, and their hourly cost is set, on the{" "}
          <Link href="/admin/team" className="link">
            Team
          </Link>{" "}
          page.
        </p>
      </div>
      </Editable>
    </div>
  );
}
