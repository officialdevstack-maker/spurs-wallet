CREATE SCHEMA IF NOT EXISTS "wallet";

CREATE TABLE IF NOT EXISTS "wallet"."provider_virtual_accounts" (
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
  CONSTRAINT "provider_virtual_accounts_status_check" CHECK ("status" IN ('creating', 'active', 'failed', 'unknown'))
);

DO $$ BEGIN
  ALTER TABLE "wallet"."provider_virtual_accounts"
    ADD CONSTRAINT "provider_virtual_accounts_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "spurs"."users"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "provider_virtual_accounts_user_provider_idx"
  ON "wallet"."provider_virtual_accounts" ("user_id", "provider");
CREATE UNIQUE INDEX IF NOT EXISTS "provider_virtual_accounts_account_number_idx"
  ON "wallet"."provider_virtual_accounts" ("account_number");
CREATE INDEX IF NOT EXISTS "provider_virtual_accounts_user_idx"
  ON "wallet"."provider_virtual_accounts" ("user_id");
