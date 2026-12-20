# Spurs Wallet

Spurs Wallet stores personal customer balances and Spurs Business workspace balances.
Workspace accounts are separate from personal accounts; transfers between them are
recorded atomically in both ledgers.

## Database

Apply `drizzle/0001_workspace_wallet_accounts.sql` to the Wallet database before
deploying code that calls the workspace wallet endpoints. The migration is
idempotent. `scripts/push.mjs` also creates these tables for a fresh database.

Apply the provider virtual accounts migration before deploying code that loads
the dashboard:

```bash
npm run db:migrate:provider-virtual-accounts
```

It creates the `wallet.provider_virtual_accounts` table and indexes if they do
not already exist.

Workspace wallet endpoints are internal-only and require the existing
`x-internal-secret` service credential. Amounts are integer minor units, and
transfer/debit references must be stable across retries.

## Getting Started

Copy `.env.example` to `.env` and fill in the required database and sign-in
settings before starting the development server. Keep `.env` private; never
commit real credentials.

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Spurs Accounts sign-in

Wallet uses the `@spurs/auth` Node Accounts SDK for its Next.js session, proxy,
and OIDC routes. Configure these server-side environment variables:

- `APP_URL`: the public Wallet origin (for example, `https://wallet.spurs.com.ng`)
- `SPURS_ISSUER`: the Accounts OIDC issuer (for example,
  `https://accounts.spurs.com.ng/api/oidc`)
- `SPURS_CLIENT_ID`: the Wallet OIDC client ID
- `SPURS_CLIENT_SECRET`: set only for a confidential OIDC client
- `SPURS_SESSION_SECRET`: a private random secret, for example generated with
  `openssl rand -base64 32`

Register `<APP_URL>/auth/callback` as the OIDC redirect URI. Keep the session
secret in the runtime environment; do not put it in `next.config.ts`.

## Unified transaction history with Pay-2

Wallet remains the source of truth for balances and crypto settlement. Pay-2
stores the unified activity history shown in Wallet and retains Pay-2 checkout,
transfer, and request activity in its own ledger.

Configure these server-only Wallet environment variables:

- `PAY2_API_URL`: Pay-2's base URL (for example, `https://pay.spurs.com.ng`)
- `SPURS_SERVICE_CLIENT_ID` and `SPURS_SERVICE_CLIENT_SECRET`: a confidential
  Accounts service client registered with the `pay:service` scope
- `SPURS_ISSUER`: the same Accounts OIDC issuer used for Wallet sign-in

Map that service client's exact ID to the `wallet` product in Pay-2's
`SERVICE_CLIENTS` setting (or Admin 2's Pay runtime configuration), for example
`<client-id>=wallet`. Do not reuse the browser OIDC client or expose the secret
to client-side code. These service credentials are separate from
`SPURS_CLIENT_ID` and `SPURS_CLIENT_SECRET`, which are used for Wallet sign-in.
This OAuth service integration is used for checkout and activity APIs; funding
account provisioning uses the shared internal API secret described below.

Create the Wallet outbox table by running `node scripts/push.mjs` against the
Wallet database before deploying activity-sync code. New ledger entries enqueue
history events in the same database transaction as the balance mutation; failed
deliveries remain queued for retry and never roll back a completed Wallet
transaction.

To copy existing Wallet activity once after deployment, run
`npm run activity:backfill:pay2`. The backfill is idempotent, sends transaction
history only, and does not migrate or change Wallet balances.

## Pay-2 funding providers

Wallet requests permanent funding accounts from Pay-2 for every enabled bank
transfer provider. Add the Pay-2 Wallet-funding migration before enabling provider
settings. The top-up screen displays each active account independently.
Flutterwave card and USSD top-ups use Flutterwave-hosted checkout; PaymentPoint
currently provides bank transfer only. Wallet never collects card details.
Account provisioning also requires a verified BVN and name in Spurs Accounts,
an email on the Wallet profile, and at least one enabled bank-transfer provider.
Provisioning errors do not block the dashboard; the request is retried on a
later visit.

Set `INTERNAL_API_SECRET` in Wallet and configure the same value as
`WALLET_INTERNAL_SECRET` in Admin 2. Pay-2 uses this shared secret for its private
Wallet calls and Wallet uses it when requesting funding accounts from Pay-2.
Set `WALLET_API_URL` to Wallet's server origin and `WALLET_APP_URL` to its public
origin. Settlement calls are idempotent and credit the Wallet ledger; Pay-2 does
not own Wallet balances.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
