export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    credentials: "include",
    headers: isForm ? init.headers : { "Content-Type": "application/json", ...init.headers },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/auth/")) {
      // Session expired mid-use: hard redirect from this non-React helper.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/login";
    }
    throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`, body.code);
  }
  return res.json() as Promise<T>;
}

export type StreamEvent =
  | { type: "delta"; text: string }
  | { type: "done"; message: Message }
  | { type: "error"; error: string };

/** POSTs a question and yields NDJSON events as they arrive. */
export async function* askStream(
  conversationId: string,
  body: { content: string; familyIds?: string[] },
  signal?: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const res = await fetch(`${API_URL}/chat/conversations/${conversationId}/messages`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({}));
    yield { type: "error", error: err.error ?? `Request failed (${res.status})` };
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) yield JSON.parse(line) as StreamEvent;
    }
  }
}

// ---- Types shared with the API ----

export type User = { id: string; email: string };

export type DocVersion = {
  id: string;
  family_id: string;
  version: number;
  filename: string;
  size_bytes: number;
  page_count: number | null;
  chunk_count: number;
  status: "processing" | "ready" | "failed";
  error: string | null;
  summary: string | null;
  is_current: boolean;
  /** Embedded by a different AI model than the server now uses, so it isn't searched until re-uploaded. */
  needs_reupload?: boolean;
  created_at: string;
  ready_at: string | null;
};

export type Family = {
  familyId: string;
  filename: string;
  current: DocVersion | null;
  latest: DocVersion;
  versions: DocVersion[];
};

export type Citation = {
  n: number;
  chunkId: string;
  documentId: string;
  familyId: string;
  filename: string;
  version: number;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  score: number;
  outdated?: boolean;
};

export type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  flags: { noAnswer?: boolean; ungrounded?: boolean; redacted?: boolean; noDocuments?: boolean };
  created_at: string;
};

export type Conversation = { id: string; title: string; updated_at: string };
