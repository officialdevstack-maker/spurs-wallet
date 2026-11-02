CREATE TABLE IF NOT EXISTS "wallet"."workspace_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "asset" text NOT NULL,
  "balance" numeric(38,0) DEFAULT '0' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "workspace_accounts_balance_nonnegative" CHECK ("balance" >= 0)
);

CREATE TABLE IF NOT EXISTS "wallet"."workspace_transactions" (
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
  CONSTRAINT "workspace_transactions_source_check" CHECK ("source" IN ('transfer_in', 'transfer_out', 'provider_purchase'))
);

DO $$ BEGIN
  ALTER TABLE "wallet"."workspace_transactions"
    ADD CONSTRAINT "workspace_transactions_account_id_fk"
    FOREIGN KEY ("account_id") REFERENCES "wallet"."workspace_accounts"("id") ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN null; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "workspace_accounts_workspace_asset_idx"
  ON "wallet"."workspace_accounts" ("workspace_id","asset");
CREATE UNIQUE INDEX IF NOT EXISTS "workspace_transactions_reference_idx"
  ON "wallet"."workspace_transactions" ("reference");
CREATE INDEX IF NOT EXISTS "workspace_transactions_workspace_idx"
  ON "wallet"."workspace_transactions" ("workspace_id");
CREATE INDEX IF NOT EXISTS "workspace_transactions_related_idx"
  ON "wallet"."workspace_transactions" ("related_ref");
