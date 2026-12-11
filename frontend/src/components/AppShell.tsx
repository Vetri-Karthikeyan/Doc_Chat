"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { api, type User } from "@/lib/api";

const UserContext = createContext<User | null>(null);
export const useUser = () => useContext(UserContext);

/** Auth guard + top navigation for signed-in pages. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    api<{ user: User }>("/auth/me")
      .then((r) => setUser(r.user))
      .catch(() => router.replace("/login"));
  }, [router]);

  async function logout() {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }

  if (!user) {
    return <div className="flex h-full items-center justify-center text-sm text-stone-400">Loading…</div>;
  }

  const tab = (href: string, label: string) => (
    <Link
      href={href}
      className={`rounded-md px-2 py-1.5 text-sm font-medium sm:px-3 ${
        pathname.startsWith(href) ? "bg-stone-200/70 text-stone-900" : "text-stone-600 hover:bg-stone-100"
      }`}
    >
      {label}
    </Link>
  );

  return (
    <UserContext.Provider value={user}>
      <div className="flex h-full flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-stone-200 bg-white px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-6">
            <Link href="/chat" className="font-semibold tracking-tight">
              DocChat
            </Link>
            <nav className="flex gap-1">
              {tab("/chat", "Ask")}
              {tab("/documents", "Documents")}
            </nav>
          </div>
          <div className="flex min-w-0 items-center gap-1 text-sm sm:gap-3">
            <Link href="/account" title={user.email} className="min-w-0 truncate text-stone-500 hover:text-stone-800">
              {/* The full email would crowd out the nav on phones. */}
              <span className="sm:hidden">Account</span>
              <span className="hidden max-w-[16rem] truncate sm:inline-block sm:align-bottom">{user.email}</span>
            </Link>
            <button onClick={logout} className="shrink-0 rounded-md px-2 py-1 text-stone-600 hover:bg-stone-100">
              Sign out
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1">{children}</div>
      </div>
    </UserContext.Provider>
  );
}
