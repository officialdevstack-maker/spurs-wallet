// Spurs Wallet funds fiat top-ups through Spurs Pay's private API via
// @spurs-cloud/pay (SpursPayInternal). This module keeps the original function
// names + shape so lib/topup.ts doesn't change.
import { SpursPayInternal } from "@spurs-cloud/pay";
import { createServiceClient } from "@spurs/auth/service";
import { z } from "zod";

// PAY_INTERNAL_URL overrides the SDK's baked-in production URL for local dev.
const pay = () => new SpursPayInternal({ baseUrl: process.env.PAY_INTERNAL_URL, internalSecret: process.env.INTERNAL_API_SECRET });

export interface PayPayment {
  reference: string;
  amount: number;
  currency: string;
  status: "pending" | "successful" | "failed";
  checkoutUrl: string;
  metadata: Record<string, unknown>;
  paidAt: string | null;
}

export async function createPayPayment(input: {
  merchant: string;
  amount: number;
  currency?: string;
  description?: string;
  reference?: string;
  callbackUrl?: string;
  metadata?: Record<string, unknown>;
}): Promise<PayPayment> {
  return (await pay().createPayment(input)) as unknown as PayPayment;
}

export async function getPayPayment(reference: string): Promise<PayPayment | null> {
  return (await pay().getPayment(reference)) as unknown as PayPayment | null;
}

const pay2CheckoutResult = z.object({
  reference: z.string().regex(/^SPY_[A-Z0-9]{16}$/),
  checkoutUrl: z.string().url(),
  replayed: z.boolean(),
});
const pay2CheckoutStatus = z.object({
  status: z.enum(["creating", "pending", "credited", "failed", "unknown", "not_found"]),
  amountKobo: z.string().regex(/^\d+$/).optional(),
});
const pay2Methods = z.object({
  methods: z.array(z.object({
    id: z.enum(["card", "ussd"]),
    providers: z.array(z.enum(["flutterwave", "paymentpoint"])),
  })),
});

function getPay2Client() {
  const issuer = process.env.SPURS_ISSUER;
  const clientId = process.env.SPURS_SERVICE_CLIENT_ID;
  const clientSecret = process.env.SPURS_SERVICE_CLIENT_SECRET;
  if (!issuer || !clientId || !clientSecret) {
    throw new Error("Wallet-to-Pay-2 checkout is not configured.");
  }
  return createServiceClient({ issuer, clientId, clientSecret, scope: "pay:service" });
}

function getPay2Endpoint(path: string) {
  const base = process.env.PAY2_API_URL;
  if (!base) throw new Error("PAY2_API_URL is required for Wallet checkout.");
  return `${base.replace(/\/+$/, "")}${path}`;
}

export async function createPay2Checkout(input: {
  sub: string;
  name: string;
  email: string;
  amountKobo: number;
  method: "card" | "ussd";
  idempotencyKey: string;
}) {
  const response = await getPay2Client().fetch(getPay2Endpoint("/api/service/funding/checkout"), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": input.idempotencyKey,
    },
    body: JSON.stringify({
      sub: input.sub,
      name: input.name,
      email: input.email,
      amountKobo: String(input.amountKobo),
      method: input.method,
    }),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Pay-2 checkout returned HTTP ${response.status}.`);
  const parsed = pay2CheckoutResult.safeParse(await response.json());
  if (!parsed.success) throw new Error("Pay-2 returned an invalid checkout response.");
  return parsed.data;
}

export async function getPay2CheckoutStatus(sub: string, reference: string) {
  const url = new URL(getPay2Endpoint("/api/service/funding/checkout"));
  url.searchParams.set("sub", sub);
  url.searchParams.set("reference", reference);
  const response = await getPay2Client().fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Pay-2 checkout status returned HTTP ${response.status}.`);
  const parsed = pay2CheckoutStatus.safeParse(await response.json());
  if (!parsed.success) throw new Error("Pay-2 returned an invalid checkout status.");
  return parsed.data;
}

export async function getPay2CheckoutMethods() {
  const response = await getPay2Client().fetch(getPay2Endpoint("/api/service/funding/methods"), {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Pay-2 payment methods returned HTTP ${response.status}.`);
  const parsed = pay2Methods.safeParse(await response.json());
  if (!parsed.success) throw new Error("Pay-2 returned invalid payment method settings.");
  return parsed.data.methods;
}

/* ----------------------- bank rails (withdrawals) ------------------------ */
// These use Pay's private endpoints directly — the published SDK doesn't cover
// them yet. Pay still hides which processor actually moves the money.

const PAY_BASE = (process.env.PAY_INTERNAL_URL ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const INTERNAL = process.env.INTERNAL_API_SECRET ?? "";
const headers = { "x-internal-secret": INTERNAL, "Content-Type": "application/json", Accept: "application/json" };

export interface Bank { name: string; code: string }

export async function listBanks(): Promise<Bank[]> {
  const res = await fetch(`${PAY_BASE}/api/private/banks`, { headers, cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!res.ok) return [];
  const body = await res.json();
  return Array.isArray(body?.banks) ? body.banks : [];
}

/** Name enquiry — confirms who owns an account before we save or pay it. */
export async function resolveBankAccount(bankCode: string, accountNumber: string): Promise<string | null> {
  const url = `${PAY_BASE}/api/private/banks?bankCode=${encodeURIComponent(bankCode)}&accountNumber=${encodeURIComponent(accountNumber)}`;
  const res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  return (await res.json())?.accountName ?? null;
}

export interface PayoutResult {
  reference: string;
  status: "successful" | "pending" | "failed";
  providerReference: string | null;
}

/** Send money out to a bank account through Pay's rails. */
export async function payoutToBank(input: {
  bankCode: string; accountNumber: string; accountName?: string;
  amount: number; currency?: string; narration?: string; reference?: string;
}): Promise<PayoutResult> {
  const res = await fetch(`${PAY_BASE}/api/private/payouts`, {
    method: "POST", headers, body: JSON.stringify({ ...input, mode: "live" }),
    cache: "no-store", signal: AbortSignal.timeout(20000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Payout failed (${res.status})`);
  return body as PayoutResult;
}
