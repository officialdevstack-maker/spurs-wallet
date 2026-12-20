import "server-only";
import { createServiceClient } from "@spurs/auth/service";
import { z } from "zod";
import { flushActivityOutbox } from "@/lib/activity-sync";

const activityItem = z.object({
  source: z.string(),
  reference: z.string(),
  title: z.string(),
  status: z.string(),
  label: z.string(),
  direction: z.enum(["in", "out"]).nullable(),
  amountMinor: z.string().regex(/^\d+$/),
  asset: z.string(),
  decimals: z.number().int().min(0).max(18),
  description: z.string().nullable(),
  createdAt: z.string().datetime(),
});

const activityResponse = z.object({ items: z.array(activityItem) });
export type UnifiedActivityItem = z.infer<typeof activityItem>;

function getClient() {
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
}

function getEndpoint(): string {
  const baseUrl = process.env.PAY2_API_URL;
  if (!baseUrl) throw new Error("PAY2_API_URL is required for unified transaction history.");
  return `${baseUrl.replace(/\/+$/, "")}/api/service/wallet/activity`;
}

export async function getPay2Activity(
  sub: string,
  asset?: string,
): Promise<{ items: UnifiedActivityItem[]; error: null } | { items: null; error: string }> {
  try {
    await flushActivityOutbox();
    const url = new URL(getEndpoint());
    url.searchParams.set("sub", sub);
    url.searchParams.set("limit", "200");
    const response = await getClient().fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`Pay-2 returned HTTP ${response.status}.`);
    const parsed = activityResponse.safeParse(await response.json());
    if (!parsed.success) throw new Error("Pay-2 returned an invalid activity response.");
    const items = asset
      ? parsed.data.items.filter((item) => item.asset === asset)
      : parsed.data.items;
    return { items, error: null };
  } catch (error) {
    console.error("Could not load unified Wallet transaction history from Pay-2.", { error });
    return { items: null, error: "Unified transaction history is temporarily unavailable." };
  }
}
