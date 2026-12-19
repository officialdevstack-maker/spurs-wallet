import { NextResponse } from "next/server";
import { spurs } from "@/lib/spurs";

export async function GET() {
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("APP_URL is required for Spurs sign-in.");
  return NextResponse.redirect(new URL(spurs.signInUrl("/dashboard"), appUrl));
}
