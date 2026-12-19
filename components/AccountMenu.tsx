"use client";

import type { SpursUser } from "@spurs/auth";
import { SpursAccountMenu } from "@spurs/auth/react";

export default function AccountMenu({ user }: { user: SpursUser }) {
  return (
    <SpursAccountMenu
      user={user}
      accent="#10b981"
      accentTo="#0d9488"
      signOutUrl="/auth/logout"
    />
  );
}
