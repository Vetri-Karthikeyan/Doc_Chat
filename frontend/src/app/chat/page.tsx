"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnswerBody, AnswerNotices, SourceList, SourcePanel } from "@/components/Answer";
import { AppShell } from "@/components/AppShell";
import { api, askStream, type Citation, type Conversation, type Family, type Message } from "@/lib/api";

export default function ChatPage() {
  return (
    <AppShell>
      <Chat />
    </AppShell>
  );
}

const SUGGESTIONS = [
  "Summarise the key obligations in this document",
  "What are the deadlines or dates mentioned?",
  "What does the table on revenue show for the last quarter?",
];

function Chat() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [families, setFamilies] = useState<Family[]>([]);
  // ?doc=<familyId> preselects a document (this component only renders client-side, after the auth check).
  const [scope, setScope] = useState<string>(() => new URLSearchParams(window.location.search).get("doc") ?? "all");
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<Citation | null>(null);
  const [showChats, setShowChats] = useState(false); // conversation drawer on phones
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadConversations = useCallback(async () => {
    const r = await api<{ conversations: Conversation[] }>("/chat/conversations");
    setConversations(r.conversations);
  }, []);

  useEffect(() => {
    api<{ conversations: Conversation[] }>("/chat/conversations")
      .then((r) => setConversations(r.conversations))
      .catch(() => {});
    api<{ families: Family[] }>("/documents")
      .then((r) => setFamilies(r.families))
      .catch(() => {});
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, streaming]);

  async function openConversation(id: string) {
    abortRef.current?.abort();
    setShowChats(false);
    setActiveId(id);
    setSource(null);
    setError(null);
    const r = await api<{ messages: Message[] }>(`/chat/conversations/${id}/messages`);
    setMessages(r.messages);
  }

  function newChat() {
    abortRef.current?.abort();
    setShowChats(false);
    setActiveId(null);
    setMessages([]);
    setSource(null);
    setError(null);
  }

  async function deleteConversation(id: string) {
    await api(`/chat/conversations/${id}`, { method: "DELETE" }).catch(() => {});
    if (id === activeId) newChat();
    loadConversations().catch(() => {});
  }

  async function send(text: string) {
    const content = text.trim();
    if (!content || streaming !== null) return;
    setError(null);
    setInput("");

    let convId = activeId;
    if (!convId) {
      const r = await api<{ conversation: Conversation }>("/chat/conversations", { method: "POST" });
      convId = r.conversation.id;
      setActiveId(convId);
    }

    const userMsg: Message = {
      id: `local-${messages.length}`,
      role: "user",
      content,
      citations: [],
      flags: {},
      created_at: "",
    };
    setMessages((m) => [...m, userMsg]);
    setStreaming("");

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      for await (const ev of askStream(
        convId,
        { content, familyIds: scope === "all" ? undefined : [scope] },
        ctrl.signal,
      )) {
        if (ev.type === "delta") setStreaming((s) => (s ?? "") + ev.text);
        else if (ev.type === "done") setMessages((m) => [...m, ev.message]);
        else if (ev.type === "error") setError(ev.error);
      }
    } catch {
      if (!ctrl.signal.aborted) setError("Connection lost while answering. Please try again.");
    } finally {
      setStreaming(null);
      loadConversations().catch(() => {});
    }
  }

  const ready = families.filter((f) => f.current);
  const noDocs = families.length > 0 ? ready.length === 0 : false;

  const conversationList = (
    <>
      <div className="p-3">
        <button
          onClick={newChat}
          className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm font-medium hover:bg-stone-100"
        >
          + New chat
        </button>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {conversations.length === 0 && <li className="px-2 py-1.5 text-sm text-stone-400">No chats yet</li>}
        {conversations.map((c) => (
          <li key={c.id} className="group flex items-center">
            <button
              onClick={() => openConversation(c.id)}
              className={`min-w-0 flex-1 truncate rounded-md px-2 py-2 text-left text-sm md:py-1.5 ${
                c.id === activeId ? "bg-stone-100 font-medium" : "text-stone-700 hover:bg-stone-50"
              }`}
            >
              {c.title}
            </button>
            {/* Hover-only with a mouse; always visible on touch screens, which can't hover. */}
            <button
              onClick={() => deleteConversation(c.id)}
              aria-label={`Delete chat ${c.title}`}
              className="ml-1 rounded px-2 py-1 text-stone-400 hover:text-red-600 pointer-fine:invisible pointer-fine:group-hover:visible pointer-fine:focus-visible:visible"
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </>
  );

  return (
    <div className="flex h-full">
      {/* Conversations: sidebar from md up, drawer below */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-stone-200 bg-white md:flex">{conversationList}</aside>
      {showChats && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Chats">
          <div className="absolute inset-0 bg-stone-900/30" onClick={() => setShowChats(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
              <p className="font-medium">Chats</p>
              <button
                onClick={() => setShowChats(false)}
                aria-label="Close chats"
                className="rounded p-2 text-stone-400 hover:bg-stone-100"
              >
                ×
              </button>
            </div>
            {conversationList}
          </aside>
        </div>
      )}

      {/* Messages */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-stone-200 bg-white px-3 py-2 md:hidden">
          <button onClick={() => setShowChats(true)} className="rounded-md px-2 py-1 text-sm text-stone-600 hover:bg-stone-100">
            ☰ Chats
          </button>
          <button onClick={newChat} className="rounded-md px-2 py-1 text-sm font-medium text-accent-700 hover:bg-stone-100">
            + New chat
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-4 py-6">
            {messages.length === 0 && streaming === null && (
              <div className="py-12 text-center">
                <h1 className="text-2xl font-semibold tracking-tight">Ask your documents</h1>
                <p className="mt-2 text-sm text-stone-500">
                  Answers cite the exact passage they came from. If the answer isn&apos;t in your documents, you&apos;ll
                  be told.
                </p>
                {noDocs || families.length === 0 ? (
                  <Link href="/documents" className="mt-6 inline-block text-sm font-medium text-accent-700 hover:underline">
                    Upload a document to get started →
                  </Link>
                ) : (
                  <div className="mt-6 flex flex-wrap justify-center gap-2">
                    {SUGGESTIONS.map((s) => (
                      <button
                        key={s}
                        onClick={() => send(s)}
                        className="rounded-full border border-stone-200 bg-white px-3 py-1.5 text-sm text-stone-600 hover:border-stone-400"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-6">
              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-stone-800 px-4 py-2 text-[15px] text-white">
                      {m.content}
                    </div>
                  </div>
                ) : (
                  <div key={m.id}>
                    {m.flags.redacted ? (
                      <p className="text-sm italic text-stone-400">{m.content}</p>
                    ) : m.flags.noAnswer || m.flags.noDocuments ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
                        <p className="text-xs font-medium uppercase tracking-wide text-amber-700">Not found in your documents</p>
                        <AnswerBody text={m.content} citations={m.citations} onCite={setSource} />
                      </div>
                    ) : (
                      <AnswerBody text={m.content} citations={m.citations} onCite={setSource} />
                    )}
                    <AnswerNotices m={m} />
                    <SourceList citations={m.citations} onCite={setSource} />
                  </div>
                ),
              )}
              {streaming !== null && (
                <div>
                  {streaming ? (
                    <AnswerBody text={streaming} citations={[]} onCite={() => {}} />
                  ) : (
                    <p className="animate-pulse text-sm text-stone-400">Searching your documents…</p>
                  )}
                </div>
              )}
              {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            </div>
            <div ref={bottomRef} />
          </div>
        </div>

        {/* Composer */}
        <div className="border-t border-stone-200 bg-white">
          <form
            className="mx-auto max-w-3xl px-4 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <div className="flex items-end gap-2 rounded-xl border border-stone-300 bg-white p-2 focus-within:border-accent-600 focus-within:ring-2 focus-within:ring-accent-100">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send(input);
                  }
                }}
                rows={1}
                placeholder="Ask a question about your documents…"
                // 16px on phones: iOS zooms into any input smaller than that.
                className="max-h-40 min-h-[36px] min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-base outline-none sm:text-[15px]"
              />
              {streaming !== null ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="rounded-lg border border-stone-300 px-3 py-1.5 text-sm"
                >
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim()}
                  className="rounded-lg bg-accent-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-700 disabled:opacity-40"
                >
                  Ask
                </button>
              )}
            </div>
            <div className="mt-2 flex items-center gap-2 text-xs text-stone-500">
              <label htmlFor="scope" className="shrink-0">
                Search in
              </label>
              <select
                id="scope"
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                className="min-w-0 max-w-xs truncate rounded border border-stone-200 bg-white px-1.5 py-0.5 text-base sm:text-xs"
              >
                <option value="all">All documents ({ready.length})</option>
                {ready.map((f) => (
                  <option key={f.familyId} value={f.familyId}>
                    {f.filename} (v{f.current!.version})
                  </option>
                ))}
              </select>
            </div>
          </form>
        </div>
      </section>

      {/* Source viewer */}
      {source && (
        <div className="fixed inset-y-0 right-0 z-40 w-full max-w-md shadow-xl lg:static lg:z-auto lg:w-96 lg:shrink-0 lg:shadow-none">
          <SourcePanel c={source} onClose={() => setSource(null)} />
        </div>
      )}
    </div>
  );
}
