import { config } from "../config.js";
import { createGeminiProvider } from "./gemini.js";
import { createLiveProvider } from "./live.js";
import { createMockProvider } from "./mock.js";
import { createOllamaProvider } from "./ollama.js";
import type { AIProvider } from "./types.js";

let provider: AIProvider | null = null;

const factories = {
  gemini: createGeminiProvider,
  ollama: createOllamaProvider,
  live: createLiveProvider,
  mock: createMockProvider,
} satisfies Record<typeof config.AI_PROVIDER, () => AIProvider>;

export function ai(): AIProvider {
  if (!provider) provider = factories[config.AI_PROVIDER]();
  return provider;
}

export type { AIProvider, ChatTurn } from "./types.js";
