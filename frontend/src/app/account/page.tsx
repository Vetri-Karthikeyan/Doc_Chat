"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AppShell, useUser } from "@/components/AppShell";
import { btn } from "@/components/Modal";
import { api, ApiError } from "@/lib/api";

export default function AccountPage() {
  return (
    <AppShell>
      <Account />
    </AppShell>
  );
}

function Account() {
  const user = useUser();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/me", { method: "DELETE", body: JSON.stringify({ password }) });
      router.replace("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete account");
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Account</h1>
      <p className="mt-1 break-all text-sm text-stone-500">Signed in as {user?.email}</p>

      <form onSubmit={remove} className="mt-8 rounded-xl border border-red-200 bg-white p-5">
        <h2 className="font-medium text-red-700">Delete account</h2>
        <p className="mt-1 text-sm text-stone-600">
          Permanently deletes your account, every document and version, all extracted text and search indexes, and all
          conversations. This can&apos;t be undone.
        </p>
        <label htmlFor="pw" className="mt-4 block text-sm font-medium">
          Confirm with your password
        </label>
        <input
          id="pw"
          type="password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2 text-base sm:text-sm"
        />
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={busy} className={`${btn.danger} mt-4`}>
          {busy ? "Deleting…" : "Delete my account and data"}
        </button>
      </form>
    </div>
  );
}
