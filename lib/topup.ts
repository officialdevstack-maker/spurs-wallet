import { randomBytes } from "node:crypto";
import { createPayPayment, getPayPayment } from "@/lib/pay-client";
import { createPay2Checkout, getPay2CheckoutStatus } from "@/lib/pay-client";
import { getSession } from "@/lib/auth";
import { creditOnce } from "@/lib/wallet";
import { maybeAwardFirstDeposit } from "@/lib/bonus";
import { getAsset, DEFAULT_ASSET } from "@/lib/assets";

// Shared top-up logic, used by both the private API (accounts/baas) and the
// Wallet's own UI. Top-ups settle in fiat through Spurs Pay; crypto is on-chain.

export async function startTopup(user: string, amount: number, assetCode = DEFAULT_ASSET, callbackUrl?: string) {
  const asset = getAsset(assetCode);
  if (asset.kind !== "fiat") throw new Error("Only fiat balances can be topped up via card/transfer.");
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("Amount must be a positive integer (minor units).");

  const reference = "wtp_" + randomBytes(12).toString("hex");
  // The customer returns to callbackUrl after paying; carry the ref so we can verify.
  const returnUrl = callbackUrl
    ? callbackUrl + (callbackUrl.includes("?") ? "&" : "?") + "ref=" + reference
    : undefined;
  const payment = await createPayPayment({
    merchant: user,
    amount,
    currency: asset.code,
    description: "Spurs Wallet top-up",
    reference,
    callbackUrl: returnUrl,
    metadata: { walletTopup: true, walletUser: user, asset: asset.code },
  });
  return { checkoutUrl: payment.checkoutUrl, reference: payment.reference };
}

export async function startHostedTopup(
  user: { sub: string; name?: string | null; email?: string | null },
  amount: number,
  method: "card" | "ussd",
): Promise<{ checkoutUrl: string; reference: string }> {
  const asset = getAsset(DEFAULT_ASSET);
  if (asset.kind !== "fiat" || asset.code !== "NGN") {
    throw new Error("Card and USSD checkout currently supports NGN only.");
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error("Amount must be positive whole minor units.");
  }
  if (!user.name?.trim() || !user.email?.trim()) {
    throw new Error("Add your name and email to your Spurs account before paying online.");
  }
  const result = await createPay2Checkout({
    sub: user.sub,
    name: user.name,
    email: user.email,
    amountKobo: amount,
    method,
    idempotencyKey: `wallet_${randomBytes(18).toString("hex")}`,
  });
  return { checkoutUrl: result.checkoutUrl, reference: result.reference };
}

export type FinalizeResult =
  | { status: "successful"; credited: boolean; asset: string; amount: number }
  | { status: "failed" | "pending" };

/** Confirm a top-up with Spurs Pay and credit the wallet exactly once. */
export async function finalizeTopup(reference: string): Promise<FinalizeResult> {
  if (/^SPY_[A-Z0-9]{16}$/.test(reference)) {
    const user = await getSession();
    if (!user) return { status: "failed" };
    const result = await getPay2CheckoutStatus(user.sub, reference);
    if (result.status !== "credited" && result.status !== "pending") {
      return { status: result.status === "unknown" || result.status === "creating" ? "pending" : "failed" };
    }
    return {
      status: result.status === "credited" ? "successful" : "pending",
      credited: result.status === "credited",
      asset: "NGN",
      amount: Number(result.amountKobo ?? 0),
    };
  }
  const payment = await getPayPayment(reference);
  if (!payment) return { status: "failed" };
  if (payment.status !== "successful") return { status: payment.status };

  const user = String(payment.metadata?.walletUser ?? "");
  const asset = String(payment.metadata?.asset ?? DEFAULT_ASSET);
  if (!user) return { status: "failed" };

  // creditOnce is idempotent on (source=top_up, relatedRef=reference).
  await creditOnce(user, asset, payment.amount, {
    source: "top_up",
    relatedRef: reference,
    description: "Wallet top-up",
  });
  await maybeAwardFirstDeposit(user, asset, payment.amount);
  return { status: "successful", credited: true, asset, amount: payment.amount };
}
