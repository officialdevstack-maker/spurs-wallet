import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizeInternalService } from "@/lib/api/internal-guard";
import { ASSETS, formatAsset, isAsset } from "@/lib/assets";
import { getWorkspaceBalance } from "@/lib/wallet";

const uuid = z.string().uuid();

export async function GET(req: NextRequest) {
  const auth = authorizeInternalService(req);
  if (!auth.ok) return auth.error;

  const workspace = req.nextUrl.searchParams.get("workspace") ?? "";
  const asset = req.nextUrl.searchParams.get("asset") ?? "NGN";
  if (!uuid.safeParse(workspace).success) {
    return NextResponse.json({ error: "Invalid workspace" }, { status: 400 });
  }
  if (!isAsset(asset)) return NextResponse.json({ error: "Unknown asset" }, { status: 400 });

  const balance = await getWorkspaceBalance(workspace, asset);
  return NextResponse.json({
    workspace,
    asset,
    kind: ASSETS[asset]?.kind ?? "fiat",
    balance,
    display: formatAsset(balance, asset),
  });
}
