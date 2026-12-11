import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-full max-w-2xl flex-col justify-center px-6 py-12 sm:py-20">
      <p className="text-sm font-medium text-accent-700">DocChat</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Ask your documents. See where every answer came from.</h1>
      <p className="mt-4 text-base text-stone-600 sm:text-lg">
        Upload contracts, policies, manuals and reports. Ask in plain language. Every answer cites the exact page it
        came from, and if the answer isn&apos;t in your documents, DocChat says so instead of guessing.
      </p>
      <ul className="mt-6 space-y-2 text-stone-600">
        <li>• Private to your account. Nobody else can search or see your files.</li>
        <li>• Upload a new version and answers come from it, not the old one.</li>
        <li>• Delete a document and it&apos;s gone, along with answers based on it.</li>
      </ul>
      <div className="mt-8 flex gap-3">
        <Link href="/signup" className="rounded-md bg-accent-600 px-4 py-2 font-medium text-white hover:bg-accent-700">
          Get started
        </Link>
        <Link href="/login" className="rounded-md border border-stone-300 bg-white px-4 py-2 font-medium hover:bg-stone-100">
          Sign in
        </Link>
      </div>
    </main>
  );
}
