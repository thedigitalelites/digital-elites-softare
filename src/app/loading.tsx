export default function Loading() {
  return (
    <div className="mx-auto mt-24 w-full max-w-sm px-6" aria-busy="true" aria-label="Loading">
      <div className="skeleton h-7 w-40" />
      <div className="skeleton mt-6 h-9 w-full" />
      <div className="skeleton mt-3 h-9 w-full" />
      <div className="skeleton mt-5 h-9 w-28" />
    </div>
  );
}
