"use client";

import { useEffect } from "react";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto mt-24 max-w-md px-6">
      <h1 className="page-title">This page did not load</h1>
      <p className="mt-2 text-muted">
        Something failed on the server while preparing it. Your data has not been changed. Try again, and if it keeps
        happening, tell an admin what you were doing.
      </p>
      <button type="button" className="btn btn-primary mt-5" onClick={() => retry()}>
        Try again
      </button>
    </div>
  );
}
