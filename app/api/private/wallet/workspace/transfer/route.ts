import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizeInternalService } from "@/lib/api/internal-guard";
import { formatAsset, isAsset } from "@/lib/assets";
import { transferUserToWorkspace } from "@/lib/wallet";

const Schema = z.object({
  user: z.string().min(1).max(200),
  workspace: z.string().uuid(),
  asset: z.string(),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  reference: z.string().min(3).max(120),
  description: z.string().max(200).optional(),
});

export async function POST(req: NextRequest) {
  const auth = authorizeInternalService(req);
  if (!auth.ok) return auth.error;

  const parsed = Schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload", issues: parsed.error.issues }, { status: 400 });
  }
  const { user, workspace, asset, amount, reference, description } = parsed.data;
  if (!isAsset(asset)) return NextResponse.json({ error: "Unknown asset" }, { status: 400 });

  try {
    const result = await transferUserToWorkspace(
      user,
      workspace,
      asset,
      amount,
      reference,
      description,
    );
    return NextResponse.json({
      reference,
      asset,
      amount: String(amount),
      display: "-" + formatAsset(String(amount), asset),
      userBalanceAfter: result.debit.balanceAfter,
      workspaceBalanceAfter: result.credit.balanceAfter,
    });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "Insufficient balance") {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      if (error.message.includes("reference was already used")) {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
    }
    console.error("[wallet] Workspace transfer failed", error);
    return NextResponse.json({ error: "Workspace transfer failed" }, { status: 500 });
  }
}
