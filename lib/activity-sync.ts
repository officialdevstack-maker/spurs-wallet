import "server-only";
import { createServiceClient } from "@spurs/auth/service";
import { and, asc, eq, isNull, lte } from "drizzle-orm";
import { db, activityOutbox } from "@/lib/db";

const client = () => {
  const issuer = process.env.SPURS_ISSUER;
  const clientId = process.env.SPURS_SERVICE_CLIENT_ID;
  const clientSecret = process.env.SPURS_SERVICE_CLIENT_SECRET;
  if (!issuer || !clientId || !clientSecret) {
    throw new Error("Wallet-to-Pay-2 activity sync is not configured.");
  }
  return createServiceClient({
    issuer,
    clientId,
    clientSecret,
    scope: "pay:service",
  });
};

function endpoint(): string {
  const base = process.env.PAY2_API_URL;
  if (!base) throw new Error("PAY2_API_URL is required for Wallet activity sync.");
  return `${base.replace(/\/+$/, "")}/api/service/wallet/activity`;
}

export async function deliverActivityOutbox(): Promise<void> {
  const service = client();
  const url = endpoint();
  const pending = await db
    .select()
    .from(activityOutbox)
    .where(and(isNull(activityOutbox.sentAt), lte(activityOutbox.nextAttemptAt, new Date())))
    .orderBy(asc(activityOutbox.createdAt))
    .limit(25);

  for (const event of pending) {
    try {
      const response = await service.fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": event.payload.reference,
        },
        body: JSON.stringify(event.payload),
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`Pay-2 returned HTTP ${response.status}.`);
      await db
        .update(activityOutbox)
        .set({ sentAt: new Date(), lastError: null })
        .where(eq(activityOutbox.id, event.id));
    } catch (error) {
      const attempts = event.attempts + 1;
      const delayMs = Math.min(60 * 60_000, 1000 * 2 ** Math.min(attempts, 12));
      const message = error instanceof Error ? error.message : "Unknown delivery error.";
      await db
        .update(activityOutbox)
        .set({
          attempts,
          nextAttemptAt: new Date(Date.now() + delayMs),
          lastError: message.slice(0, 500),
        })
        .where(eq(activityOutbox.id, event.id));
      console.error("Wallet activity delivery failed; it will be retried.", {
        reference: event.payload.reference,
        error,
      });
    }
  }
}

export async function flushActivityOutbox(): Promise<void> {
  try {
    await deliverActivityOutbox();
  } catch (error) {
    console.error("Wallet activity outbox could not be processed.", { error });
  }
}
