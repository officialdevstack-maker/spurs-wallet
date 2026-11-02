import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizeInternalService } from "@/lib/api/internal-guard";
import { formatAsset, isAsset } from "@/lib/assets";
import { transferWorkspaceToUser } from "@/lib/wallet";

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
    const result = await transferWorkspaceToUser(
      workspace,
      user,
      asset,
      amount,
      reference,
      description,
    );
    return NextResponse.json({
      reference,
      asset,
      amount: String(amount),
      display: "+" + formatAsset(String(amount), asset),
      userBalanceAfter: result.credit.balanceAfter,
      workspaceBalanceAfter: result.debit.balanceAfter,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Insufficient workspace balance") {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof Error && error.message.includes("reference was already used")) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("[wallet] Workspace refund failed", error);
    return NextResponse.json({ error: "Workspace refund failed" }, { status: 500 });
  }
}
