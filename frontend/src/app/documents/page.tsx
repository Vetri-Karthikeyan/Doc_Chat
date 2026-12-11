"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { btn, Modal } from "@/components/Modal";
import { api, ApiError, type DocVersion, type Family } from "@/lib/api";

const ACCEPT = ".pdf,.docx,.txt,.md,.markdown";

type Notice = { kind: "error" | "info"; text: string };
type PendingChoice = { file: File; match: Family; resolve: (replace: boolean | null) => void };

export default function DocumentsPage() {
  return (
    <AppShell>
      <Documents />
    </AppShell>
  );
}

function Documents() {
  const [families, setFamilies] = useState<Family[] | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [uploading, setUploading] = useState(0);
  const [choice, setChoice] = useState<PendingChoice | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ family: Family; version?: DocVersion } | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<Family | null>(null);

  const load = useCallback(async () => {
    const r = await api<{ families: Family[] }>("/documents");
    setFamilies(r.families);
    return r.families;
  }, []);

  useEffect(() => {
    api<{ families: Family[] }>("/documents")
      .then((r) => setFamilies(r.families))
      .catch(() => {});
  }, []);

  // Poll while anything is processing.
  const processing = families?.some((f) => f.latest.status === "processing");
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(() => load().catch(() => {}), 2000);
    return () => clearInterval(t);
  }, [processing, load]);

  const notify = (n: Notice) => setNotices((prev) => [n, ...prev].slice(0, 4));

  async function uploadOne(file: File, replacesFamilyId?: string) {
    const form = new FormData();
    form.append("file", file);
    if (replacesFamilyId) form.append("replacesFamilyId", replacesFamilyId);
    setUploading((n) => n + 1);
    try {
      await api("/documents", { method: "POST", body: form });
    } catch (err) {
      notify({ kind: "error", text: `${file.name}: ${err instanceof ApiError ? err.message : "upload failed"}` });
    } finally {
      setUploading((n) => n - 1);
    }
  }

  /** Same filename as an existing document? Ask whether it's a new version. Returns null if cancelled. */
  function askReplace(file: File, match: Family) {
    return new Promise<boolean | null>((resolve) => setChoice({ file, match, resolve }));
  }

  async function handleFiles(files: FileList | File[]) {
    const list = families ?? [];
    for (const file of Array.from(files)) {
      const match = list.find((f) => f.filename.toLowerCase() === file.name.toLowerCase());
      let replaces: string | undefined;
      if (match) {
        const answer = await askReplace(file, match);
        setChoice(null);
        if (answer === null) continue;
        if (answer) replaces = match.familyId;
      }
      await uploadOne(file, replaces);
    }
    await load().catch(() => {});
  }

  async function doDelete() {
    if (!confirmDelete) return;
    const { family, version } = confirmDelete;
    setConfirmDelete(null);
    try {
      const r = await api<{ deleted: number; redactedAnswers: number }>(
        version ? `/documents/${version.id}` : `/documents/family/${family.familyId}`,
        { method: "DELETE" },
      );
      notify({
        kind: "info",
        text: `Deleted ${version ? `version ${version.version} of ` : ""}${family.filename}${
          r.redactedAnswers ? ` and removed ${r.redactedAnswers} answer(s) based on it` : ""
        }.`,
      });
    } catch (err) {
      notify({ kind: "error", text: err instanceof ApiError ? err.message : "Delete failed" });
    }
    await load().catch(() => {});
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-4 py-6 sm:py-8">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Documents</h1>
            <p className="mt-1 text-sm text-stone-500">
              Only you can see these. Answers come from the current version of each document.
            </p>
          </div>
          <button className={btn.primary} onClick={() => fileInput.current?.click()}>
            Upload
          </button>
        </div>

        <input
          ref={fileInput}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            if (e.target.files) handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={versionInput}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            const target = versionTarget.current;
            e.target.value = "";
            if (f && target) {
              await uploadOne(f, target.familyId);
              await load().catch(() => {});
            }
          }}
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInput.current?.click()}
          className={`mt-6 cursor-pointer rounded-xl border-2 border-dashed px-6 py-8 text-center text-sm transition ${
            dragging ? "border-accent-600 bg-accent-50" : "border-stone-300 bg-white hover:border-stone-400"
          }`}
        >
          <p className="font-medium">
            <span className="pointer-coarse:hidden">Drop files here or click to upload</span>
            <span className="hidden pointer-coarse:inline">Tap to choose files</span>
          </p>
          <p className="mt-1 text-stone-500">PDF, Word (.docx), text or Markdown · up to 25 MB each</p>
          {uploading > 0 && <p className="mt-2 text-accent-700">Uploading {uploading} file(s)…</p>}
        </div>

        {notices.length > 0 && (
          <div className="mt-4 space-y-2">
            {notices.map((n, i) => (
              <div
                key={i}
                className={`flex items-start justify-between gap-3 rounded-md px-3 py-2 text-sm ${
                  n.kind === "error" ? "bg-red-50 text-red-700" : "bg-accent-50 text-accent-700"
                }`}
              >
                <span className="min-w-0 break-words">{n.text}</span>
                <button
                  aria-label="Dismiss"
                  onClick={() => setNotices((p) => p.filter((_, j) => j !== i))}
                  className="opacity-60 hover:opacity-100"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="mt-6 space-y-3">
          {families === null && <p className="text-sm text-stone-400">Loading…</p>}
          {families?.length === 0 && (
            <p className="rounded-xl border border-stone-200 bg-white px-4 py-6 text-center text-sm text-stone-500">
              No documents yet. Upload one to start asking questions.
            </p>
          )}
          {families?.map((f) => (
            <FamilyCard
              key={f.familyId}
              family={f}
              onNewVersion={() => {
                versionTarget.current = f;
                versionInput.current?.click();
              }}
              onDelete={(version) => setConfirmDelete({ family: f, version })}
            />
          ))}
        </div>
      </div>

      {choice && (
        <Modal
          title="Is this a new version?"
          onClose={() => choice.resolve(null)}
          actions={
            <>
              <button className={btn.ghost} onClick={() => choice.resolve(null)}>
                Cancel
              </button>
              <button className={btn.secondary} onClick={() => choice.resolve(false)}>
                Keep both
              </button>
              <button className={btn.primary} onClick={() => choice.resolve(true)}>
                New version
              </button>
            </>
          }
        >
          You already have <strong>{choice.match.filename}</strong>. If <strong>{choice.file.name}</strong> is a newer
          version, answers will come only from the new one once it&apos;s processed. The old version is kept in the
          history but is never searched.
        </Modal>
      )}

      {confirmDelete && (
        <Modal
          title={confirmDelete.version ? `Delete version ${confirmDelete.version.version}?` : "Delete document?"}
          onClose={() => setConfirmDelete(null)}
          actions={
            <>
              <button className={btn.secondary} onClick={() => setConfirmDelete(null)}>
                Cancel
              </button>
              <button className={btn.danger} onClick={doDelete}>
                Delete permanently
              </button>
            </>
          }
        >
          {confirmDelete.version ? (
            <>This permanently deletes version {confirmDelete.version.version} of </>
          ) : (
            <>This permanently deletes every version of </>
          )}
          <strong>{confirmDelete.family.filename}</strong>, its extracted text and search index, and removes any chat
          answers that quoted it. This can&apos;t be undone.
        </Modal>
      )}
    </div>
  );
}

function FamilyCard({
  family,
  onNewVersion,
  onDelete,
}: {
  family: Family;
  onNewVersion: () => void;
  onDelete: (version?: DocVersion) => void;
}) {
  const [showVersions, setShowVersions] = useState(false);
  const { current, latest } = family;
  const updating = latest.status === "processing" && current && latest.id !== current.id;
  const failedUpdate = latest.status === "failed" && current && latest.id !== current.id;
  const shown = current ?? latest;

  return (
    <div className="rounded-xl border border-stone-200 bg-white p-4">
      {/* Phones: name on top, actions below. From sm up: side by side. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 max-w-full truncate font-medium">{family.filename}</h2>
            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-xs text-stone-600">v{shown.version}</span>
            <StatusBadge doc={shown} />
          </div>
          <p className="mt-0.5 text-xs text-stone-500">
            {shown.page_count ? `${shown.page_count} pages · ` : ""}
            {formatBytes(shown.size_bytes)} · uploaded {new Date(shown.created_at).toLocaleString()}
          </p>
        </div>
        <div className="-ml-2 flex shrink-0 flex-wrap items-center gap-1 sm:ml-0">
          {current && (
            <Link href={`/chat?doc=${family.familyId}`} className={btn.ghost}>
              Ask
            </Link>
          )}
          <button className={btn.ghost} onClick={onNewVersion}>
            New version
          </button>
          <button className={`${btn.ghost} text-red-600 hover:bg-red-50`} onClick={() => onDelete()}>
            Delete
          </button>
        </div>
      </div>

      {updating && (
        <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Processing version {latest.version}… Answers still use version {current!.version} until it&apos;s ready.
        </p>
      )}
      {failedUpdate && (
        <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          Version {latest.version} failed: {latest.error} Answers still use version {current!.version}.
        </p>
      )}
      {!current && latest.status === "failed" && (
        <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{latest.error}</p>
      )}
      {current?.needs_reupload && !updating && (
        <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
          This document was indexed with a different AI model than the one now in use, so it isn&apos;t searched. Upload it
          again with &ldquo;New version&rdquo; to make it searchable.
        </p>
      )}

      {current?.summary && (
        <div className="mt-3 rounded-md bg-stone-50 px-3 py-2 text-sm text-stone-700">
          <span className="mr-1 text-xs font-medium uppercase tracking-wide text-stone-400">Overview</span>
          {current.summary}
          <span className="mt-1 block text-xs text-stone-400">
            AI-generated to help you see what&apos;s inside. Check the document before relying on it.
          </span>
        </div>
      )}

      {family.versions.length > 1 && (
        <div className="mt-3">
          <button className="text-xs font-medium text-stone-500 hover:text-stone-800" onClick={() => setShowVersions((s) => !s)}>
            {showVersions ? "Hide" : "Show"} version history ({family.versions.length})
          </button>
          {showVersions && (
            <ul className="mt-2 divide-y divide-stone-100 rounded-md border border-stone-100 text-sm">
              {family.versions.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
                  <span className="min-w-0 break-words">
                    v{v.version} · {v.filename} · {new Date(v.created_at).toLocaleDateString()}{" "}
                    {v.is_current ? (
                      <span className="text-accent-700">current</span>
                    ) : (
                      <span className="text-stone-400">{v.status === "ready" ? "superseded, not searched" : v.status}</span>
                    )}
                  </span>
                  {!v.is_current && (
                    <button className="text-xs text-red-600 hover:underline" onClick={() => onDelete(v)}>
                      Delete
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function StatusBadge({ doc }: { doc: DocVersion }) {
  if (doc.status === "ready" && doc.needs_reupload)
    return <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800">Re-upload needed</span>;
  if (doc.status === "ready") return <span className="rounded bg-accent-50 px-1.5 py-0.5 text-xs text-accent-700">Ready</span>;
  if (doc.status === "failed") return <span className="rounded bg-red-50 px-1.5 py-0.5 text-xs text-red-700">Failed</span>;
  return (
    <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" /> Processing
    </span>
  );
}

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
