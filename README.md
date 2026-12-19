# Spurs Wallet

Spurs Wallet stores personal customer balances and Spurs Business workspace balances.
Workspace accounts are separate from personal accounts; transfers between them are
recorded atomically in both ledgers.

## Database

Apply `drizzle/0001_workspace_wallet_accounts.sql` to the Wallet database before
deploying code that calls the workspace wallet endpoints. The migration is
idempotent. `scripts/push.mjs` also creates these tables for a fresh database.

Workspace wallet endpoints are internal-only and require the existing
`x-internal-secret` service credential. Amounts are integer minor units, and
transfer/debit references must be stable across retries.

## Getting Started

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

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
