import pkg from "@next/env";
pkg.loadEnvConfig(process.cwd());
import postgres from "postgres";
const sql = postgres(process.env.DATABASE_SYNC_URL, { ssl: "require", max: 1, prepare: false });
try {
  await sql`CREATE SCHEMA IF NOT EXISTS "wallet"`;

  await sql`CREATE TABLE IF NOT EXISTS "wallet"."accounts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "user_id" text NOT NULL,
    "asset" text NOT NULL,
    "balance" numeric(38,0) DEFAULT '0' NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL)`;

  await sql`CREATE TABLE IF NOT EXISTS "wallet"."transactions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "user_id" text NOT NULL,
    "account_id" uuid NOT NULL,
    "asset" text NOT NULL,
    "direction" text NOT NULL,
    "amount" numeric(38,0) NOT NULL,
    "balance_after" numeric(38,0) NOT NULL,
    "source" text NOT NULL,
    "reference" text NOT NULL,
    "related_ref" text,
    "description" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL)`;

  await sql`CREATE TABLE IF NOT EXISTS "wallet"."provider_virtual_accounts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "user_id" text NOT NULL,
    "provider" text NOT NULL,
    "bank_name" text,
    "account_number" text,
    "account_name" text,
    "status" text DEFAULT 'creating' NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "provider_virtual_accounts_provider_check" CHECK ("provider" IN ('flutterwave', 'paymentpoint')),
    CONSTRAINT "provider_virtual_accounts_status_check" CHECK ("status" IN ('creating', 'active', 'failed', 'unknown'))`;

  await sql`CREATE TABLE IF NOT EXISTS "wallet"."activity_outbox" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "transaction_id" uuid NOT NULL UNIQUE,
    "payload" jsonb NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
    "sent_at" timestamp with time zone,
    "last_error" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL)`;

  await sql`DO $$ BEGIN
    ALTER TABLE "wallet"."activity_outbox"
      ADD CONSTRAINT "activity_outbox_transaction_id_transactions_id_fk"
      FOREIGN KEY ("transaction_id") REFERENCES "wallet"."transactions"("id") ON DELETE cascade;
  EXCEPTION WHEN duplicate_object THEN null; END $$`;

  await sql`CREATE TABLE IF NOT EXISTS "wallet"."workspace_accounts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "workspace_id" uuid NOT NULL,
    "asset" text NOT NULL,
    "balance" numeric(38,0) DEFAULT '0' NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "workspace_accounts_balance_nonnegative" CHECK ("balance" >= 0))`;

  await sql`CREATE TABLE IF NOT EXISTS "wallet"."workspace_transactions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "workspace_id" uuid NOT NULL,
    "account_id" uuid NOT NULL,
    "asset" text NOT NULL,
    "direction" text NOT NULL,
    "amount" numeric(38,0) NOT NULL,
    "balance_after" numeric(38,0) NOT NULL,
    "source" text NOT NULL,
    "reference" text NOT NULL,
    "related_ref" text,
    "description" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "workspace_transactions_direction_check" CHECK ("direction" IN ('credit', 'debit')),
    CONSTRAINT "workspace_transactions_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "workspace_transactions_source_check" CHECK ("source" IN ('transfer_in', 'transfer_out', 'provider_purchase)))`;

  await sql`DO $$ BEGIN
    ALTER TABLE "wallet"."workspace_transactions"
      ADD CONSTRAINT "workspace_transactions_account_id_fk"
      FOREIGN KEY ("account_id") REFERENCES "wallet"."workspace_accounts"("id") ON DELETE RESTRICT;
  EXCEPTION WHEN duplicate_object THEN null; END $$`;

  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "workspace_accounts_workspace_asset_idx"
    ON "wallet"."workspace_accounts" ("workspace_id","asset")`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "workspace_transactions_reference_idx"
    ON "wallet"."workspace_transactions" ("reference")`;
  await sql`CREATE INDEX IF NOT EXISTS "workspace_transactions_workspace_idx"
    ON "wallet"."workspace_transactions" ("workspace_id")`;
  await sql`CREATE INDEX IF NOT EXISTS "workspace_transactions_related_idx"
    ON "wallet"."workspace_transactions" ("related_ref")`;

  const fk = async (t, name, col) => sql`DO $$ BEGIN
    ALTER TABLE ${sql(`wallet.${t}`)} ADD CONSTRAINT ${sql(name)} FOREIGN KEY (${sql(col)}) REFERENCES "spurs"."users"("id") ON DELETE cascade;
  EXCEPTION WHEN duplicate_object THEN null; END $$`;
  await fk("accounts", "accounts_user_id_users_id_fk", "user_id");
  await fk("transactions", "transactions_user_id_users_id_fk", "user_id");
  await fk("provider_virtual_accounts", "provider_virtual_accounts_user_id_users_id_fk", "user_id");
  await sql`DO $$ BEGIN
    ALTER TABLE "wallet"."transactions" ADD CONSTRAINT "transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "wallet"."accounts"("id") ON DELETE cascade;
  EXCEPTION WHEN duplicate_object THEN null; END $$`;

  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "accounts_user_asset_idx" ON "wallet"."accounts" ("user_id","asset")`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "transactions_reference_idx" ON "wallet"."transactions" ("reference")`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "provider_virtual_accounts_user_provider_idx"
    ON "wallet"."provider_virtual_accounts" ("user_id","provider")`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "provider_virtual_accounts_account_number_idx"
    ON "wallet"."provider_virtual_accounts" ("account_number")`;
  await sql`CREATE INDEX IF NOT EXISTS "provider_virtual_accounts_user_idx"
    ON "wallet"."provider_virtual_accounts" ("user_id")`;
  await sql`CREATE INDEX IF NOT EXISTS "activity_outbox_pending_idx" ON "wallet"."activity_outbox" ("sent_at","next_attempt_at")`;
  await sql`CREATE INDEX IF NOT EXISTS "transactions_user_idx" ON "wallet"."transactions" ("user_id")`;
  await sql`CREATE INDEX IF NOT EXISTS "transactions_related_idx" ON "wallet"."transactions" ("related_ref")`;

  console.log("wallet schema ready");
} finally { await sql.end(); }
