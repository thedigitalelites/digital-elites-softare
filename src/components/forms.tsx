"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { emptyState, type FormState } from "@/lib/form-state";

/** A single-use link the server returned for handing over by hand, in a box that is easy to copy from. */
export function LinkToCopy({ link, label = "Link to copy" }: { link: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="mt-2 flex flex-wrap items-center gap-2">
      <input
        readOnly
        value={link}
        aria-label={label}
        className="input tabular h-8 min-w-0 flex-1 text-[0.9rem]"
        onFocus={(e) => e.currentTarget.select()}
      />
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => {
          navigator.clipboard
            ?.writeText(link)
            .then(() => setCopied(true))
            .catch(() => setCopied(false));
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}

/** A secret the server returned for copying now, because it is not shown again. */
function SecretOnce({ secret }: { secret: { label: string; value: string } }) {
  return (
    <span className="mt-2 block" data-secret>
      <span className="font-semibold">{secret.label}</span>
      <LinkToCopy link={secret.value} label={secret.label} />
    </span>
  );
}

export function FormMessage({ state }: { state: FormState }) {
  if (state.error) {
    return (
      <p role="alert" className="alert alert-error">
        {state.error}
      </p>
    );
  }
  if (state.ok) {
    return (
      <div role="status" className="alert alert-ok">
        {state.ok}
        {state.link ? <LinkToCopy link={state.link} /> : null}
        {state.secret ? <SecretOnce secret={state.secret} /> : null}
      </div>
    );
  }
  return null;
}

/**
 * A form wired to a server action. Unlike a bare `<form action>`, it keeps
 * what the person typed when the server rejects the input, and can clear
 * itself after a successful add.
 */
export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel = "Saving…",
  className,
  resetOnSuccess = false,
  submitClassName = "btn btn-primary",
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  children: ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  className?: string;
  resetOnSuccess?: boolean;
  submitClassName?: string;
}) {
  const [state, formAction, pending] = useActionState(action, emptyState);
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  }

  return (
    <form ref={ref} onSubmit={onSubmit} className={className} noValidate>
      {children}
      <FormMessage state={state} />
      <div>
        <button type="submit" className={submitClassName} disabled={pending}>
          {pending ? pendingLabel : submitLabel}
        </button>
      </div>
    </form>
  );
}

/** Runs server actions from event handlers and keeps the last result for display. */
export function useServerAction() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<FormState>(emptyState);

  function run(action: () => Promise<FormState>, onOk?: () => void) {
    start(async () => {
      const next = await action();
      setResult(next);
      if (!next.error) onOk?.();
    });
  }

  return { pending, result, run, clear: () => setResult(emptyState) };
}

/**
 * A destructive action that asks once more before it runs. The first press
 * swaps the label for a confirmation; pressing again within a few seconds does it.
 */
export function ConfirmButton({
  action,
  label,
  confirmLabel,
  className = "btn btn-danger btn-sm",
  onDone,
}: {
  action: () => Promise<FormState>;
  label: string;
  confirmLabel: string;
  className?: string;
  onDone?: () => void;
}) {
  const [armed, setArmed] = useState(false);
  const { pending, result, run } = useServerAction();

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={className}
        disabled={pending}
        onClick={() => {
          if (!armed) {
            setArmed(true);
            return;
          }
          setArmed(false);
          run(action, onDone);
        }}
      >
        {pending ? "Working…" : armed ? confirmLabel : label}
      </button>
      {result.error ? (
        <span role="alert" className="text-[0.9rem] text-danger">
          {result.error}
        </span>
      ) : null}
    </span>
  );
}

/** A plain button that runs one server action and shows an error beside it if the action fails. */
export function ActionButton({
  action,
  children,
  className = "btn btn-secondary btn-sm",
  pendingLabel,
}: {
  action: () => Promise<FormState>;
  children: ReactNode;
  className?: string;
  pendingLabel?: string;
}) {
  const { pending, result, run } = useServerAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className={className} disabled={pending} onClick={() => run(action)}>
        {pending && pendingLabel ? pendingLabel : children}
      </button>
      {result.error ? (
        <span role="alert" className="text-[0.9rem] text-danger">
          {result.error}
        </span>
      ) : null}
    </span>
  );
}

/**
 * A button for an action whose outcome is worth reading: it shows the
 * confirmation as well as any error, and a link to copy when the server
 * returns one. With `confirmLabel` it asks once more before running.
 */
export function ResultButton({
  action,
  children,
  confirmLabel,
  className = "btn btn-secondary btn-sm",
}: {
  action: () => Promise<FormState>;
  children: ReactNode;
  confirmLabel?: string;
  className?: string;
}) {
  const [armed, setArmed] = useState(false);
  const { pending, result, run } = useServerAction();

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);

  return (
    <span className="inline-flex max-w-full flex-col gap-1.5">
      <span>
        <button
          type="button"
          className={className}
          disabled={pending}
          onClick={() => {
            if (confirmLabel && !armed) {
              setArmed(true);
              return;
            }
            setArmed(false);
            run(action);
          }}
        >
          {pending ? "Working…" : armed && confirmLabel ? confirmLabel : children}
        </button>
      </span>
      {result.error ? (
        <span role="alert" className="text-[0.9rem] text-danger">
          {result.error}
        </span>
      ) : result.ok ? (
        <span role="status" className="text-[0.9rem] text-body">
          {result.ok}
          {result.link ? <LinkToCopy link={result.link} /> : null}
          {result.secret ? <SecretOnce secret={result.secret} /> : null}
        </span>
      ) : null}
    </span>
  );
}
