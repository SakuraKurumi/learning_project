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

/**
 * 云端代理地址（.env VITE_AI_PROXY_URL）：Key 在云函数环境变量里，前端不再内置。
 * 必须直接写 import.meta.env.X：本地开发服务器只认这一种写法，绕一下（类型断言、可选链）就读不到。
 */
export const AI_PROXY_URL = import.meta.env.VITE_AI_PROXY_URL as string | undefined;

/** The Ark model. Default 豆包（无自带 Key）走云端 ai-proxy 代理；自带 Key 直连 Ark。 */
export function arkModel(settings: LlmSettings): LanguageModel | null {
  if (!isArk(settings) || !settings.customModel || !settings.customEndpoint) return null;

  // 代理模式：apiKey 为空或占位值时，走云端 ai-proxy 函数——真实 Key 只在函数环境变量里
  if (AI_PROXY_URL && (!settings.apiKey || settings.apiKey === "proxy")) {
    const openai = createOpenAI({
      apiKey: "proxy",
      baseURL: AI_PROXY_URL,
    });
    return openai.chat(settings.customModel);
  }

  const openai = createOpenAI({
    apiKey: settings.apiKey || "",
    baseURL: settings.customEndpoint,
    fetch: arkFetch() as unknown as typeof fetch,
  });
  return openai.chat(settings.customModel);
}
