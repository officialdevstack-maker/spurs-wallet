import { loadEnvConfig } from "@next/env";
import postgres from "postgres";
import { createServiceClient } from "@spurs/auth/service";

loadEnvConfig(process.cwd());

const required = ["DATABASE_SYNC_URL", "SPURS_ISSUER", "SPURS_SERVICE_CLIENT_ID", "SPURS_SERVICE_CLIENT_SECRET", "PAY2_API_URL"];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
}

const decimals = { NGN: 2, USD: 2, USDT: 6, BTC: 8, ETH: 18, SOL: 9 };
const endpoint = `${process.env.PAY2_API_URL.replace(/\/+$/, "")}/api/service/wallet/activity`;
const service = createServiceClient({
  issuer: process.env.SPURS_ISSUER,
  clientId: process.env.SPURS_SERVICE_CLIENT_ID,
  clientSecret: process.env.SPURS_SERVICE_CLIENT_SECRET,
  scope: "pay:service",
});
const sql = postgres(process.env.DATABASE_SYNC_URL, { ssl: "require", max: 1, prepare: false });

try {
  const rows = await sql`
    SELECT user_id, reference, asset, direction, amount, source, related_ref, description, created_at
    FROM wallet.transactions
    ORDER BY created_at ASC, id ASC
  `;
  let recorded = 0;
  const failures = [];

  for (const row of rows) {
    try {
      const precision = decimals[row.asset];
      if (precision === undefined) throw new Error(`Unsupported asset ${row.asset}.`);
      const response = await service.fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": row.reference,
        },
        body: JSON.stringify({
          sub: row.user_id,
          reference: row.reference,
          asset: row.asset,
          decimals: precision,
          direction: row.direction,
          amountMinor: String(row.amount),
          source: row.source,
          relatedRef: row.related_ref,
          description: row.description,
          occurredAt: new Date(row.created_at).toISOString(),
        }),
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`Pay-2 returned HTTP ${response.status}.`);
      recorded += 1;
    } catch (error) {
      failures.push({ reference: row.reference, message: error instanceof Error ? error.message : "Unknown error." });
      console.error("Could not backfill Wallet activity.", { reference: row.reference, error });
    }
  }

  console.log(`Processed ${rows.length} Wallet transactions; ${recorded} accepted by Pay-2; ${failures.length} failed.`);
  if (failures.length) process.exitCode = 1;
} finally {
  await sql.end();
}
