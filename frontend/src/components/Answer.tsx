"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Citation, Message } from "@/lib/api";

/** Turns "[2]" markers into links the renderer swaps for clickable citation chips. */
const withCiteLinks = (text: string) => text.replace(/\[(\d{1,3})\](?!\()/g, "[\\[$1\\]](#cite-$1)");

export function pageLabel(c: Pick<Citation, "pageStart" | "pageEnd">) {
  if (!c.pageStart) return null;
  return c.pageStart === c.pageEnd ? `p. ${c.pageStart}` : `pp. ${c.pageStart}–${c.pageEnd}`;
}

export function AnswerBody({
  text,
  citations,
  onCite,
}: {
  text: string;
  citations: Citation[];
  onCite: (c: Citation) => void;
}) {
  return (
    <div className="prose-answer text-[15px]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => url}
        components={{
          a: ({ href, children }) => {
            if (href?.startsWith("#cite-")) {
              const n = Number(href.slice(6));
              const c = citations.find((x) => x.n === n);
              return (
                <button
                  type="button"
                  disabled={!c}
                  onClick={() => c && onCite(c)}
                  title={c ? `${c.filename} ${pageLabel(c) ?? ""}` : undefined}
                  className="mx-0.5 inline-flex h-[18px] min-w-[18px] -translate-y-px items-center justify-center rounded bg-accent-100 px-1 align-middle text-[11px] font-semibold text-accent-700 hover:bg-accent-600 hover:text-white disabled:opacity-60"
                >
                  {n}
                </button>
              );
            }
            // Links inside answers come from document text: show them but don't make them clickable.
            return <span className="underline decoration-dotted">{children}</span>;
          },
          img: () => null,
        }}
      >
        {withCiteLinks(text)}
      </ReactMarkdown>
    </div>
  );
}

export function AnswerNotices({ m }: { m: Message }) {
  if (m.flags.redacted) return null;
  if (m.flags.ungrounded) {
    return (
      <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">
        This answer has no source citations, so it couldn&apos;t be checked against your documents. Don&apos;t rely on it
        without verifying.
      </p>
    );
  }
  if (m.citations.some((c) => c.outdated)) {
    return (
      <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
        Some sources for this answer are from a document version that has since been replaced. Ask again to get an
        answer from the current version.
      </p>
    );
  }
  return null;
}

export function SourceList({ citations, onCite }: { citations: Citation[]; onCite: (c: Citation) => void }) {
  if (!citations.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {citations.map((c) => (
        <button
          key={c.n}
          onClick={() => onCite(c)}
          className="flex max-w-full items-center gap-1.5 rounded-md border border-stone-200 bg-white px-2 py-1 text-left text-xs hover:border-accent-600"
        >
          <span className="font-semibold text-accent-700">{c.n}</span>
          <span className="truncate">{c.filename}</span>
          <span className="shrink-0 text-stone-400">
            v{c.version}
            {pageLabel(c) ? ` · ${pageLabel(c)}` : ""}
          </span>
          {c.outdated && <span className="shrink-0 rounded bg-amber-100 px-1 text-amber-800">old version</span>}
        </button>
      ))}
    </div>
  );
}

/** Side panel showing the exact passage an answer cited. Table rows are shown as a table. */
export function SourcePanel({ c, onClose }: { c: Citation; onClose: () => void }) {
  const lines = c.content.split("\n");
  return (
    <aside className="flex h-full flex-col border-l border-stone-200 bg-white">
      <div className="flex items-start justify-between gap-2 border-b border-stone-200 p-4">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-stone-400">Source {c.n}</p>
          <p className="truncate font-medium">{c.filename}</p>
          <p className="text-xs text-stone-500">
            Version {c.version}
            {pageLabel(c) ? ` · ${pageLabel(c)}` : ""} · relevance {Math.round(c.score * 100)}%
          </p>
          {c.outdated && (
            <p className="mt-1 text-xs text-amber-700">This version has been replaced or deleted since this answer.</p>
          )}
        </div>
        <button onClick={onClose} aria-label="Close source" className="rounded p-2 text-stone-400 hover:bg-stone-100">
          ×
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm leading-relaxed">
        <p className="mb-3 text-xs text-stone-500">The exact passage the answer was based on:</p>
        <div className="space-y-1 rounded-md bg-stone-50 p-3 font-mono text-[12.5px]">
          {lines.map((l, i) =>
            l.includes(" | ") ? (
              <div key={i} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${l.split(" | ").length}, minmax(0, 1fr))` }}>
                {l.split(" | ").map((cell, j) => (
                  <span key={j} className="break-words border-b border-stone-200">
                    {cell}
                  </span>
                ))}
              </div>
            ) : (
              <p key={i}>{l}</p>
            ),
          )}
        </div>
      </div>
    </aside>
  );
}
