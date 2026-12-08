import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto mt-24 max-w-md px-6">
      <h1 className="page-title">Nothing here</h1>
      <p className="mt-2 text-muted">
        The page or item may have been moved, archived or deleted, or you may not have access to it.
      </p>
      <Link href="/" className="btn btn-primary mt-5">
        Go to home
      </Link>
    </div>
  );
}
