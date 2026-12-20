import { requireUser } from "@/lib/auth";
import { getFundingAccounts } from "@/lib/virtual-account";
import Sidebar from "@/components/Sidebar";
import MobileNav from "@/components/MobileNav";
import AddMoney from "@/components/AddMoney";
import AccountMenu from "@/components/AccountMenu";
import { Wallet } from "lucide-react";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [va] = await getFundingAccounts(user.sub);
  const account = va?.bankName && va.accountNumber && va.accountName
    ? { bankName: va.bankName, accountNumber: va.accountNumber, accountName: va.accountName }
    : null;

  return (
    <div className="min-h-screen flex-1 bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <Sidebar />

      <div className="flex min-h-screen flex-col md:pl-60">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-neutral-200 bg-white/90 px-5 backdrop-blur sm:px-8 dark:border-neutral-800 dark:bg-neutral-950/90">
          <div className="flex items-center gap-2 md:hidden">
            <MobileNav />
            <span className="flex items-center gap-2 font-semibold">
              <span className="grid h-6 w-6 place-items-center rounded-md bg-emerald-600 text-white"><Wallet size={13} /></span>
              Spurs Wallet
            </span>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <AddMoney account={account} />
            <AccountMenu user={user} />
          </div>
        </header>

        <main className="flex-1 p-5 sm:p-8">
          <div className="mx-auto max-w-5xl">{children}</div>
        </main>
      </div>
    </div>
  );
}