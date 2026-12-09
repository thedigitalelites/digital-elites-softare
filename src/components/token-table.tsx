import { revokeTokenAction } from "@/actions/api";
import { ResultButton } from "@/components/forms";
import { tokenState } from "@/lib/api-data";
import { formatDate, relativeTime } from "@/lib/format";

type Row = {
  id: string;
  name: string;
  hint: string;
  scopes: string[];
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  ownerName?: string | null;
  roleName?: string | null;
};

/** A list of API tokens. `who` adds a column saying whose token it is or which role it acts as. */
export function TokenTable({ rows, who, canRevoke, label }: { rows: Row[]; who?: "owner" | "role"; canRevoke: boolean; label: string }) {
  const now = new Date();
  return (
    <div className="overflow-x-auto">
      <table className="table min-w-[52rem]" aria-label={label}>
        <thead>
          <tr>
            <th>Token</th>
            {who ? <th>{who === "owner" ? "Belongs to" : "Acts as"}</th> : null}
            <th>May do</th>
            <th>Last used</th>
            <th>Status</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((token) => {
            const state = tokenState(token, now);
            return (
              <tr key={token.id} data-token={token.name}>
                <td>
                  <span className="font-bold text-ink">{token.name}</span>
                  <span className="code mt-0.5 block w-fit">{token.hint}</span>
                </td>
                {who ? <td>{(who === "owner" ? token.ownerName : token.roleName) ?? "Removed"}</td> : null}
                <td className="max-w-[18rem] text-[0.9rem] text-body">{token.scopes.join(", ")}</td>
                <td>{token.lastUsedAt ? relativeTime(token.lastUsedAt, now) : <span className="text-muted">Never</span>}</td>
                <td>
                  {state === "active" ? (
                    <>
                      <span className="font-semibold text-ink">Active</span>
                      <span className="block text-[0.9rem] text-muted">{token.expiresAt ? `Until ${formatDate(token.expiresAt.toISOString().slice(0, 10))}` : "No end date"}</span>
                    </>
                  ) : (
                    <span className="text-muted">{state === "revoked" ? "Revoked" : "Expired"}</span>
                  )}
                </td>
                <td className="text-right">
                  {state === "active" && canRevoke ? (
                    <ResultButton action={revokeTokenAction.bind(null, token.id)} confirmLabel="Confirm revoke" className="btn btn-danger btn-sm">
                      Revoke
                    </ResultButton>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
