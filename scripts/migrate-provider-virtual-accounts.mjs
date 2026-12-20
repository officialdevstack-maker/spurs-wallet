import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import env from "@next/env";
import postgres from "postgres";

env.loadEnvConfig(process.cwd());

const connectionString = process.env.DATABASE_SYNC_URL;
if (!connectionString) {
  throw new Error("DATABASE_SYNC_URL must be set before applying Wallet migrations.");
}

const migrationPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "drizzle",
  "0002_provider_virtual_accounts.sql",
);
const migration = await readFile(migrationPath, "utf8");
const sql = postgres(connectionString, { ssl: "require", max: 1, prepare: false });

try {
  await sql.begin((transaction) => transaction.unsafe(migration));
  console.log("Applied provider virtual accounts migration.");
} finally {
  await sql.end();
}
