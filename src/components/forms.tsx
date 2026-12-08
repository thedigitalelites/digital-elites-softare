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
      <p role="status" className="alert alert-ok">
        {state.ok}
      </p>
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
