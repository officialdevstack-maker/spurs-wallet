import type { SpursUser } from "@spurs/auth";
import { spurs } from "@/lib/spurs";
import { db, spursUsers } from "@/lib/db";
import { ensureVirtualAccount } from "@/lib/virtual-account";

/** Wallet's app-local session uses OIDC through the Node Accounts SDK. */
export type Session = SpursUser;

/** Current Spurs user in a server component / action, or null. */
export async function getSession(): Promise<Session | null> {
  return spurs.getUser();
}

/**
 * Wallet rows are foreign-keyed to `spurs.users`, so make sure the shared user
 * row exists before we touch balances. Cheap and idempotent.
 */
async function ensureSpursUser(user: SpursUser): Promise<void> {
  await db
    .insert(spursUsers)
    .values({ id: user.sub, name: user.name ?? null, email: user.email ?? null })
    .onConflictDoNothing();
}

/** Like getSession but bounces to Spurs sign-in when signed out. */
export async function requireUser(): Promise<Session> {
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("APP_URL is required for Spurs sign-in.");
  const user = await spurs.requireUser(new URL("/dashboard", appUrl).toString());
  await ensureSpursUser(user);

  // Give every wallet user a dedicated bank-transfer account (idempotent).
  // Best-effort: if Pay is unreachable, the wallet still works — the account
  // is provisioned on a later visit.
  try {
    await ensureVirtualAccount(user.sub, user.name ?? user.email ?? "Spurs user");
  } catch {
    /* provisioning is retried on the next request */
  }

  return user;
}
