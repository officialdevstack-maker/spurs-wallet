import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, providerVirtualAccounts, virtualAccounts, type VirtualAccount } from "@/lib/db";
import { creditOnce } from "@/lib/wallet";
import { maybeAwardFirstDeposit } from "@/lib/bonus";

// The Wallet doesn't own a bank relationship — Spurs Pay does. So we ask Pay to
// provision a dedicated NUBAN through whichever processor the admin has chosen
// (Flutterwave / PaymentPoint / Moniepoint), then store it against the user.
export async function getVirtualAccount(userId: string): Promise<VirtualAccount | null> {
  const [va] = await db.select().from(virtualAccounts).where(eq(virtualAccounts.userId, userId)).limit(1);
  return va ?? null;
}

const providerAccountsResponse = z.object({
  accounts: z.array(z.object({
    provider: z.enum(["flutterwave", "paymentpoint"]),
    status: z.enum(["creating", "active", "failed", "unknown"]),
    accountNumber: z.string().regex(/^\d{8,20}$/).nullable(),
    accountName: z.string().nullable(),
    bankName: z.string().nullable(),
  })),
});
const providerAccountsErrorResponse = z.object({
  error: z.object({ message: z.string() }),
});

export async function ensureProviderVirtualAccounts(user: {
  sub: string;
  name?: string | null;
  email?: string | null;
}): Promise<void> {
  if (!user.name?.trim() || !user.email?.trim()) {
    throw new Error("A name and email are required to create provider funding accounts.");
  }
  const baseUrl = process.env.PAY2_API_URL;
  if (!baseUrl) throw new Error("PAY2_API_URL is required for funding account provisioning.");
  const secret = process.env.INTERNAL_API_SECRET;
  if (!secret) throw new Error("INTERNAL_API_SECRET is required for funding account provisioning.");
  const endpoint = new URL(
    `${baseUrl.replace(/\/+$/, "")}/api/private/wallet/funding/accounts`,
  );
  if (process.env.NODE_ENV === "production" && endpoint.protocol !== "https:") {
    throw new Error("PAY2_API_URL must use HTTPS for funding account provisioning.");
  }
  const response = await fetch(
    endpoint,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "x-internal-secret": secret,
      },
      body: JSON.stringify({ sub: user.sub, name: user.name, email: user.email }),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    },
  );
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const error = providerAccountsErrorResponse.safeParse(body);
    const detail = error.success ? ` ${error.data.error.message}` : "";
    throw new Error(`Pay-2 funding account provisioning returned HTTP ${response.status}.${detail}`);
  }
  const parsed = providerAccountsResponse.safeParse(await response.json());
  if (!parsed.success) throw new Error("Pay-2 returned invalid funding account details.");

  for (const account of parsed.data.accounts) {
    await db
      .insert(providerVirtualAccounts)
      .values({
        userId: user.sub,
        provider: account.provider,
        bankName: account.bankName,
        accountNumber: account.accountNumber,
        accountName: account.accountName,
        status: account.status,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [providerVirtualAccounts.userId, providerVirtualAccounts.provider],
        set: {
          bankName: account.bankName,
          accountNumber: account.accountNumber,
          accountName: account.accountName,
          status: account.status,
          updatedAt: new Date(),
        },
      });
  }
}

export async function getFundingAccounts(userId: string) {
  const accounts = await db
    .select()
    .from(providerVirtualAccounts)
    .where(and(eq(providerVirtualAccounts.userId, userId), eq(providerVirtualAccounts.status, "active")));
  const ready = accounts.filter(
    (account) => account.accountNumber && account.bankName && account.accountName,
  );
  if (ready.length > 0) return ready;
  const legacy = await getVirtualAccount(userId);
  return legacy ? [{
    id: `legacy:${legacy.userId}`,
    userId: legacy.userId,
    provider: legacy.provider ?? "Spurs Pay",
    bankName: legacy.bankName,
    accountNumber: legacy.accountNumber,
    accountName: legacy.accountName,
    status: "active",
  }] : [];
}

/**
 * Credit a wallet when a transfer lands on its dedicated account. In production
 * Spurs Pay calls this off the processor's webhook; in sandbox the deposit is
 * simulated. Idempotent on the bank reference, so a replayed webhook is safe.
 */
export async function creditVirtualAccountDeposit(
  accountNumber: string,
  amount: string | number,
  bankReference: string,
): Promise<{ credited: boolean; userId?: string }> {
  if (!/^[1-9]\d*$/.test(String(amount))) throw new Error("Deposit amount must be positive minor units.");
  const minor = BigInt(amount);
  const [providerAccount] = await db
    .select({ userId: providerVirtualAccounts.userId, status: providerVirtualAccounts.status })
    .from(providerVirtualAccounts)
    .where(and(
      eq(providerVirtualAccounts.accountNumber, accountNumber),
      eq(providerVirtualAccounts.status, "active"),
    ))
    .limit(1);
  const [va] = providerAccount
    ? []
    : await db.select().from(virtualAccounts).where(eq(virtualAccounts.accountNumber, accountNumber)).limit(1);
  const userId = providerAccount?.userId ?? va?.userId;
  if (!userId) return { credited: false };

  await creditOnce(userId, "NGN", minor, {
    source: "top_up",
    relatedRef: bankReference,
    description: "Bank transfer",
  });
  await maybeAwardFirstDeposit(userId, "NGN", minor);
  return { credited: true, userId };
}
