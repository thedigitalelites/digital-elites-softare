import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { LogoutButton } from "@/components/auth-forms";
import { Wordmark } from "@/components/ui";
import { requireClientUser } from "@/lib/auth";
import { getWorkspace } from "@/lib/workspace";
import { clientCan } from "@/lib/access";

const appName = process.env.NEXT_PUBLIC_APP_NAME ?? "The Digital Elites";

async function Brand() {
  const ws = await getWorkspace();
  if (ws?.logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={ws.logoUrl} alt={ws.name} className="h-9 w-auto max-w-[11rem] object-contain object-left" />;
  }
  return <Wordmark name={ws?.name ?? appName} />;
}

/** Shown only to client users whose role includes the invoices issued to their company. */
async function InvoicesLink() {
  const user = await requireClientUser();
  if (!clientCan(user, "invoices")) return null;
  return (
    <Link href="/portal/invoices" className="rounded-lg px-3 py-1.5 font-semibold text-body hover:bg-canvas">
      Invoices
    </Link>
  );
}

async function Account() {
  const user = await requireClientUser();
  return (
    <>
      <Link href="/account" className="font-semibold text-body hover:underline" title="Your account">
        {user.name}
      </Link>
      <LogoutButton className="btn btn-secondary btn-sm" />
    </>
  );
}

export default function PortalLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <div className="h-2.5 bg-bar print:hidden" />
      <header className="border-b border-line print:hidden">
        <div className="mx-auto flex h-16 w-full max-w-4xl items-center gap-4 px-5">
          <Link href="/portal" aria-label="Your projects">
            <Suspense fallback={<Wordmark name={appName} />}>
              <Brand />
            </Suspense>
          </Link>
          <nav aria-label="Portal" className="flex gap-1">
            <Link href="/portal" className="rounded-lg px-3 py-1.5 font-semibold text-body hover:bg-canvas">
              Projects
            </Link>
            <Suspense fallback={null}>
              <InvoicesLink />
            </Suspense>
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <Suspense fallback={null}>
              <Account />
            </Suspense>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 px-5 py-8 print:max-w-none print:p-0">{children}</main>
    </div>
  );
}
