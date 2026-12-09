import { api } from "@/lib/api/handler";
import { AREAS } from "@/lib/permissions";

/** Who the token is and what it may do. Any valid token may call this. */
export const GET = api({ any: true }, async ({ token, user }) => ({
  data: {
    token: { name: token.name, kind: token.kind, scopes: token.scopes },
    acting_as: token.kind === "personal" ? { id: user.id, name: user.name, email: user.email } : null,
    role: user.roleName,
    // What the role and the scopes allow together: what a call will actually be allowed to do.
    allowed: Object.fromEntries(AREAS.filter((area) => user.permissions[area]).map((area) => [area, { actions: user.permissions[area]?.actions ?? [], sees_money: user.permissions[area]?.money === true }])),
  },
}));
