export type ChatTurn = { role: "user" | "assistant"; content: string };

export interface AIProvider {
  /**
   * Identifies the embedding space ("provider/model"). Vectors from different models aren't comparable,
   * so each document records this and retrieval only searches documents whose value matches.
   */
  readonly embedModel: string;
  /** Embeds passages for storage. */
  embedDocuments(texts: string[]): Promise<number[][]>;
  /** Embeds a search query (asymmetric models embed queries differently). */
  embedQuery(text: string): Promise<number[]>;
  /** Scores passages against the query. Returns relevance in [0,1] per input index, best first. */
  rerank(query: string, docs: string[], topK: number): Promise<{ index: number; score: number }[]>;
  /** Streams a grounded answer. Calls onText for each delta; resolves with the full text. */
  streamAnswer(args: {
    system: string;
    messages: ChatTurn[];
    onText: (delta: string) => void;
    signal?: AbortSignal;
  }): Promise<string>;
  /** Short non-streamed completion with the fast model (query rewriting, summaries). */
  complete(args: { system: string; prompt: string; maxTokens: number }): Promise<string>;
}
