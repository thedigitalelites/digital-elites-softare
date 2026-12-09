import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EnquiryForm } from "@/components/enquiry-form";
import { Wordmark } from "@/components/ui";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Get in touch", robots: { index: false } };

/**
 * The one page that needs no sign-in. It exists only while an admin has the
 * enquiry form switched on; otherwise the address is a plain not-found.
 */
export default async function EnquiryPage() {
  const ws = await getWorkspace();
  if (!ws?.leadFormEnabled) notFound();

  return (
    <div className="flex min-h-screen flex-col">
      <div className="h-2.5 bg-bar" />
      <main className="mx-auto w-full max-w-[38rem] flex-1 px-6 pb-16 pt-14">
        {ws.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={ws.logoUrl} alt={ws.name} className="h-10 w-auto max-w-[12rem] object-contain object-left" />
        ) : (
          <Wordmark name={ws.name} />
        )}
        <div className="mt-10 h-[3px] w-10 rounded-full bg-brand" aria-hidden />
        <h1 className="page-title mt-4">Tell us what you need</h1>
        <p className="mt-2 text-muted">Send a few details and someone from {ws.name} will get back to you.</p>
        <div className="relative mt-7">
          <EnquiryForm />
        </div>
      </main>
    </div>
  );
}
