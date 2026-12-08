"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { submitEnquiryAction } from "@/actions/enquiry";
import { emptyState } from "@/lib/form-state";
import { FormMessage } from "./forms";

/** The public enquiry form. Once it has been sent, the thank-you message replaces it. */
export function EnquiryForm() {
  const [state, formAction, pending] = useActionState(submitEnquiryAction, emptyState);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  }

  if (state.ok) {
    return (
      <p role="status" className="alert alert-ok">
        {state.ok}
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="enquiry-name">
            Your name
          </label>
          <input id="enquiry-name" name="name" required maxLength={120} autoComplete="name" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="enquiry-company">
            Company <span className="font-normal text-muted">(optional)</span>
          </label>
          <input id="enquiry-company" name="company" maxLength={120} autoComplete="organization" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="enquiry-email">
            Email
          </label>
          <input id="enquiry-email" name="email" type="email" required maxLength={200} autoComplete="email" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="enquiry-phone">
            Phone <span className="font-normal text-muted">(optional)</span>
          </label>
          <input id="enquiry-phone" name="phone" type="tel" maxLength={40} autoComplete="tel" className="input" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="enquiry-message">
          What do you need help with?
        </label>
        <textarea id="enquiry-message" name="message" required rows={5} maxLength={3000} className="textarea" />
      </div>
      {/* Hidden from people and from assistive technology. Scripts that fill every field give themselves away here. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label htmlFor="enquiry-website">Leave this field empty</label>
        <input id="enquiry-website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <FormMessage state={state} />
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Sending…" : "Send enquiry"}
      </button>
    </form>
  );
}
