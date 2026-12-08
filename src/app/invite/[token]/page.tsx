import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth-shell";
import { NewPasswordForm } from "@/components/auth-forms";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { findToken, INVITE_HOURS } from "@/lib/tokens";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Accept your invitation", robots: { index: false } };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [invite, ws] = await Promise.all([findToken(token, "invite"), getWorkspace()]);
  const [person] = invite ? await db.select({ name: users.name, email: users.email, isActive: users.isActive }).from(users).where(eq(users.id, invite.userId)).limit(1) : [];
  if (!invite || !person || !person.isActive) {
    return (
      <AuthShell title="This invitation no longer works" intro={`Invitations work once and expire after ${INVITE_HOURS} hours.`}>
        <p className="alert alert-error">The link has expired or was already used. Ask whoever invited you to send a new one.</p>
      </AuthShell>
    );
  }
  return (
    <AuthShell
      title={`Welcome, ${person.name.split(/\s+/)[0]}`}
      intro={`You are joining ${ws?.name ?? "the workspace"} as ${person.email}. Choose a password to finish.`}
    >
      <NewPasswordForm token={token} purpose="invite" />
    </AuthShell>
  );
}
