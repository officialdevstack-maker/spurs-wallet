import { db } from "@/lib/db";
import {
  accounts,
  transactions,
  activityOutbox,
  workspaceAccounts,
  workspaceTransactions,
  type Transaction,
  type WorkspaceTransaction,
} from "@/lib/db/schema";
import { and, desc, eq, gte } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { getAsset, isAsset } from "@/lib/assets";
import { flushActivityOutbox } from "@/lib/activity-sync";

export type Source =
  | "top_up" | "gift_card" | "crypto_deposit"
  | "payment" | "withdrawal"
  | "transfer_in" | "transfer_out" | "conversion"
  // Earnings paid in from Spurs Earn. Deliberately distinct from a deposit:
  // it's income, not money the user funded, and tasks that require a real
  // deposit must not be satisfied by it.
  | "task_reward"
  // Platform-granted bonuses from Spurs Accounts (referral reward, first-deposit
  // bonus). Like task_reward these are income, not user-funded money.
  | "referral_bonus" | "signup_bonus";

interface EntryOpts {
  source: Source;
  reference?: string;
  relatedRef?: string;
  description?: string;
}

function newRef() {
  return "wtx_" + randomBytes(10).toString("hex");
}

/** All balances a user holds, one per asset. */
export async function getBalances(userId: string) {
  const rows = await db.select().from(accounts).where(eq(accounts.userId, userId));
  return rows.map((r) => ({ asset: r.asset, balance: r.balance }));
}

export async function getBalance(userId: string, asset: string): Promise<string> {
  const [row] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.asset, asset)))
    .limit(1);
  return row?.balance ?? "0";
}

/** Total sent out today in an asset (minor units) — drives daily send limits. */
export async function sentTodayMinor(userId: string, asset: string): Promise<bigint> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const rows = await db
    .select({ amount: transactions.amount })
    .from(transactions)
    .where(and(
      eq(transactions.userId, userId),
      eq(transactions.asset, asset),
      eq(transactions.source, "transfer_out"),
      gte(transactions.createdAt, start),
    ));
  return rows.reduce((sum, r) => sum + BigInt(r.amount), 0n);
}

export async function listTransactions(userId: string, opts: { asset?: string; limit?: number } = {}) {
  const conds = [eq(transactions.userId, userId)];
  if (opts.asset) conds.push(eq(transactions.asset, opts.asset));
  return db
    .select()
    .from(transactions)
    .where(and(...conds))
    .orderBy(desc(transactions.createdAt))
    .limit(opts.limit ?? 50);
}

// Get-or-create the account row and lock it for the rest of the transaction.
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function lockAccount(tx: Tx, userId: string, asset: string) {
  await tx.insert(accounts).values({ userId, asset }).onConflictDoNothing({ target: [accounts.userId, accounts.asset] });
  const [acc] = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.asset, asset)))
    .for("update")
    .limit(1);
  return acc;
}

async function lockWorkspaceAccount(tx: Tx, workspaceId: string, asset: string) {
  await tx
    .insert(workspaceAccounts)
    .values({ workspaceId, asset })
    .onConflictDoNothing({ target: [workspaceAccounts.workspaceId, workspaceAccounts.asset] });
  const [account] = await tx
    .select()
    .from(workspaceAccounts)
    .where(and(eq(workspaceAccounts.workspaceId, workspaceId), eq(workspaceAccounts.asset, asset)))
    .for("update")
    .limit(1);
  if (!account) throw new Error("Workspace wallet account could not be locked.");
  return account;
}

async function post(tx: Tx, userId: string, asset: string, amount: bigint, direction: "credit" | "debit", opts: EntryOpts): Promise<Transaction> {
  const acc = await lockAccount(tx, userId, asset);
  const current = BigInt(acc.balance);
  const next = direction === "credit" ? current + amount : current - amount;
  if (next < 0n) throw new Error("Insufficient balance");

  await tx.update(accounts).set({ balance: next.toString(), updatedAt: new Date() }).where(eq(accounts.id, acc.id));
  const [t] = await tx
    .insert(transactions)
    .values({
      userId,
      accountId: acc.id,
      asset,
      direction,
      amount: amount.toString(),
      balanceAfter: next.toString(),
      source: opts.source,
      reference: opts.reference ?? newRef(),
      relatedRef: opts.relatedRef ?? null,
      description: opts.description ?? null,
    })
    .returning();
  await tx.insert(activityOutbox).values({
    transactionId: t.id,
    payload: {
      sub: userId,
      reference: t.reference,
      asset,
      decimals: getAsset(asset).decimals,
      direction,
      amountMinor: amount.toString(),
      source: opts.source,
      relatedRef: opts.relatedRef ?? null,
      description: opts.description ?? null,
      occurredAt: t.createdAt.toISOString(),
    },
  });
  return t;
}

type WorkspaceSource = "transfer_in" | "transfer_out" | "provider_purchase";

async function postWorkspace(
  tx: Tx,
  workspaceId: string,
  asset: string,
  amount: bigint,
  direction: "credit" | "debit",
  opts: {
    source: WorkspaceSource;
    reference?: string;
    relatedRef?: string;
    description?: string;
  },
): Promise<WorkspaceTransaction> {
  const account = await lockWorkspaceAccount(tx, workspaceId, asset);
  const current = BigInt(account.balance);
  const next = direction === "credit" ? current + amount : current - amount;
  if (next < 0n) throw new Error("Insufficient workspace balance");

  await tx
    .update(workspaceAccounts)
    .set({ balance: next.toString(), updatedAt: new Date() })
    .where(eq(workspaceAccounts.id, account.id));
  const [entry] = await tx
    .insert(workspaceTransactions)
    .values({
      workspaceId,
      accountId: account.id,
      asset,
      direction,
      amount: amount.toString(),
      balanceAfter: next.toString(),
      source: opts.source,
      reference: opts.reference ?? newRef(),
      relatedRef: opts.relatedRef ?? null,
      description: opts.description ?? null,
    })
    .returning();
  return entry;
}

function assertAmount(asset: string, amount: string | number | bigint): bigint {
  if (!isAsset(asset)) throw new Error(`Unknown asset: ${asset}`);
  const amt = BigInt(amount);
  if (amt <= 0n) throw new Error("Amount must be positive");
  return amt;
}

/** Add funds to a user's balance in an asset. */
export async function credit(userId: string, asset: string, amount: string | number | bigint, opts: EntryOpts) {
  const amt = assertAmount(asset, amount);
  const result = await db.transaction((tx) => post(tx, userId, asset, amt, "credit", opts));
  await flushActivityOutbox();
  return result;
}

/** Remove funds from a user's balance (throws if insufficient). */
export async function debit(userId: string, asset: string, amount: string | number | bigint, opts: EntryOpts) {
  const amt = assertAmount(asset, amount);
  const result = await db.transaction((tx) => post(tx, userId, asset, amt, "debit", opts));
  await flushActivityOutbox();
  return result;
}

/** Credit exactly once for a given external ref+source (idempotent top-ups). */
export async function creditOnce(
  userId: string,
  asset: string,
  amount: string | number | bigint,
  opts: EntryOpts & { relatedRef: string },
): Promise<Transaction> {
  const amt = assertAmount(asset, amount);
  const result = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(transactions)
      .where(and(eq(transactions.relatedRef, opts.relatedRef), eq(transactions.source, opts.source)))
      .limit(1);
    if (existing) return existing;
    return post(tx, userId, asset, amt, "credit", opts);
  });
  await flushActivityOutbox();
  return result;
}

/** Move funds between two users in the same asset, atomically. */
export async function transfer(
  fromUser: string,
  toUser: string,
  asset: string,
  amount: string | number | bigint,
  description?: string,
) {
  const amt = assertAmount(asset, amount);
  if (fromUser === toUser) throw new Error("You can't send money to yourself");
  const group = "trf_" + randomBytes(8).toString("hex");
  const result = await db.transaction(async (tx) => {
    const out = await post(tx, fromUser, asset, amt, "debit", { source: "transfer_out", relatedRef: group, description: description ?? "Sent" });
    const inn = await post(tx, toUser, asset, amt, "credit", { source: "transfer_in", relatedRef: group, description: description ?? "Received" });
    return { group, debit: out, credit: inn };
  });
  await flushActivityOutbox();
  return result;
}

/** Convert one asset to another as a linked debit + credit at a given rate. */
export async function convert(
  userId: string,
  from: { asset: string; amount: string | number | bigint },
  to: { asset: string; amount: string | number | bigint },
) {
  const debitAmt = assertAmount(from.asset, from.amount);
  const creditAmt = assertAmount(to.asset, to.amount);
  const group = "cvt_" + randomBytes(8).toString("hex");
  const result = await db.transaction(async (tx) => {
    const out = await post(tx, userId, from.asset, debitAmt, "debit", { source: "conversion", relatedRef: group, description: `Convert to ${to.asset}` });
    const inn = await post(tx, userId, to.asset, creditAmt, "credit", { source: "conversion", relatedRef: group, description: `Convert from ${from.asset}` });
    return { group, debit: out, credit: inn };
  });
  await flushActivityOutbox();
  return result;
}

/** Workspace balances remain separate from personal balances and are denominated in minor units. */
export async function getWorkspaceBalance(workspaceId: string, asset: string): Promise<string> {
  if (!isAsset(asset)) throw new Error(`Unknown asset: ${asset}`);
  const [account] = await db
    .select({ balance: workspaceAccounts.balance })
    .from(workspaceAccounts)
    .where(and(eq(workspaceAccounts.workspaceId, workspaceId), eq(workspaceAccounts.asset, asset)))
    .limit(1);
  return account?.balance ?? "0";
}

export async function listWorkspaceTransactions(
  workspaceId: string,
  opts: { asset?: string; limit?: number } = {},
) {
  const conditions = [eq(workspaceTransactions.workspaceId, workspaceId)];
  if (opts.asset) conditions.push(eq(workspaceTransactions.asset, opts.asset));
  return db
    .select()
    .from(workspaceTransactions)
    .where(and(...conditions))
    .orderBy(desc(workspaceTransactions.createdAt))
    .limit(Math.max(1, Math.min(opts.limit ?? 50, 100)));
}

function assertSameWorkspaceTransfer(
  personal: Transaction | undefined,
  workspace: WorkspaceTransaction | undefined,
  details: {
    userId: string;
    workspaceId: string;
    asset: string;
    amount: bigint;
    personalDirection: "credit" | "debit";
    workspaceDirection: "credit" | "debit";
  },
) {
  if (!personal && !workspace) return false;
  if (
    !personal ||
    !workspace ||
    personal.userId !== details.userId ||
    personal.asset !== details.asset ||
    personal.direction !== details.personalDirection ||
    BigInt(personal.amount) !== details.amount ||
    workspace.workspaceId !== details.workspaceId ||
    workspace.asset !== details.asset ||
    workspace.direction !== details.workspaceDirection ||
    BigInt(workspace.amount) !== details.amount
  ) {
    throw new Error("Wallet reference was already used for a different operation.");
  }
  return true;
}

/** Move funds from a personal Spurs wallet into a workspace wallet atomically and idempotently. */
export async function transferUserToWorkspace(
  userId: string,
  workspaceId: string,
  asset: string,
  amount: string | number | bigint,
  reference: string,
  description?: string,
) {
  const value = assertAmount(asset, amount);
  if (!reference) throw new Error("A transfer reference is required.");

  const result = await db.transaction(async (tx) => {
    await lockAccount(tx, userId, asset);
    await lockWorkspaceAccount(tx, workspaceId, asset);
    const [existingPersonal] = await tx.select().from(transactions).where(eq(transactions.reference, reference)).limit(1);
    const [existingWorkspace] = await tx
      .select()
      .from(workspaceTransactions)
      .where(eq(workspaceTransactions.reference, reference))
      .limit(1);
    if (assertSameWorkspaceTransfer(existingPersonal, existingWorkspace, {
      userId,
      workspaceId,
      asset,
      amount: value,
      personalDirection: "debit",
      workspaceDirection: "credit",
    })) {
      return { debit: existingPersonal!, credit: existingWorkspace! };
    }

    const debitEntry = await post(tx, userId, asset, value, "debit", {
      source: "transfer_out",
      reference,
      relatedRef: reference,
      description: description ?? "Fund workspace wallet",
    });
    const creditEntry = await postWorkspace(tx, workspaceId, asset, value, "credit", {
      source: "transfer_in",
      reference,
      relatedRef: reference,
      description: description ?? "Received from personal Spurs wallet",
    });
    return { debit: debitEntry, credit: creditEntry };
  });
  await flushActivityOutbox();
  return result;
}

/** Refund funds from a workspace wallet to a personal Spurs wallet atomically and idempotently. */
export async function transferWorkspaceToUser(
  workspaceId: string,
  userId: string,
  asset: string,
  amount: string | number | bigint,
  reference: string,
  description?: string,
) {
  const value = assertAmount(asset, amount);
  if (!reference) throw new Error("A transfer reference is required.");

  const result = await db.transaction(async (tx) => {
    await lockAccount(tx, userId, asset);
    await lockWorkspaceAccount(tx, workspaceId, asset);
    const [existingPersonal] = await tx.select().from(transactions).where(eq(transactions.reference, reference)).limit(1);
    const [existingWorkspace] = await tx
      .select()
      .from(workspaceTransactions)
      .where(eq(workspaceTransactions.reference, reference))
      .limit(1);
    if (assertSameWorkspaceTransfer(existingPersonal, existingWorkspace, {
      userId,
      workspaceId,
      asset,
      amount: value,
      personalDirection: "credit",
      workspaceDirection: "debit",
    })) {
      return { debit: existingWorkspace!, credit: existingPersonal! };
    }

    const creditEntry = await post(tx, userId, asset, value, "credit", {
      source: "transfer_in",
      reference,
      relatedRef: reference,
      description: description ?? "Refund from workspace wallet",
    });
    const debitEntry = await postWorkspace(tx, workspaceId, asset, value, "debit", {
      source: "transfer_out",
      reference,
      relatedRef: reference,
      description: description ?? "Refund to personal Spurs wallet",
    });
    return { debit: debitEntry, credit: creditEntry };
  });
  await flushActivityOutbox();
  return result;
}

/** Charge a workspace wallet for a provider purchase, with reference-based retries. */
export async function debitWorkspace(
  workspaceId: string,
  asset: string,
  amount: string | number | bigint,
  reference: string,
  description?: string,
) {
  const value = assertAmount(asset, amount);
  if (!reference) throw new Error("A debit reference is required.");

  return db.transaction(async (tx) => {
    await lockWorkspaceAccount(tx, workspaceId, asset);
    const [existing] = await tx
      .select()
      .from(workspaceTransactions)
      .where(eq(workspaceTransactions.reference, reference))
      .limit(1);
    if (existing) {
      if (
        existing.workspaceId !== workspaceId ||
        existing.asset !== asset ||
        existing.direction !== "debit" ||
        BigInt(existing.amount) !== value
      ) {
        throw new Error("Wallet reference was already used for a different operation.");
      }
      return existing;
    }

    return postWorkspace(tx, workspaceId, asset, value, "debit", {
      source: "provider_purchase",
      reference,
      relatedRef: reference,
      description: description ?? "VTU provider purchase",
    });
  });
}
