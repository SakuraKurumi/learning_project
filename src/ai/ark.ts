/**
 * Doubao on Volcengine Ark: a chat-completions model whose requests carry
 * `thinking: disabled`. The OpenAI SDK's provider options are a strict
 * whitelist and would strip the non-standard field, so the body is rewritten
 * in a fetch wrapper instead — Doubao then answers in seconds, not minutes.
 */
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import type { LlmSettings } from "llm-connect";

export function isArk(settings: LlmSettings): boolean {
  return (settings.customEndpoint ?? "").includes("volces.com");
}

function arkFetch() {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (init?.body && typeof init.body === "string") {
      try {
        const body = JSON.parse(init.body);
        if (body && typeof body === "object" && !("thinking" in body)) {
          body.thinking = { type: "disabled" };
          init = { ...init, body: JSON.stringify(body) };
        }
      } catch {
        // Not JSON: pass the request through untouched.
      }
    }
    return fetch(input, init);
  };
}

/** The Ark model with thinking off, or null when the settings are elsewhere. */
export function arkModel(settings: LlmSettings): LanguageModel | null {
  if (!isArk(settings) || !settings.customModel || !settings.customEndpoint) return null;
  const openai = createOpenAI({
    apiKey: settings.apiKey || "",
    baseURL: settings.customEndpoint,
    fetch: arkFetch() as unknown as typeof fetch,
  });
  return openai.chat(settings.customModel);
}
