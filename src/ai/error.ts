/**
 * 模型调用出错的人话描述。这一小块必须保持轻：
 * 界面里不少地方只是为了「认出这是模型错误、能不能重试」就引它，
 * 不能把它和真正发起请求的大件（ai SDK、zod）绑在同一个模块里，
 * 否则那些页面会把大件拖进首屏（2026-12-08 启动提速时拆出来）。
 */
import { describeError, type LlmErrorCode, type LlmSettings } from "llm-connect";

export class AiError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

/** What each kind of failure means for the user, ahead of the provider's own words. */
const FAILURES: Record<LlmErrorCode, string> = {
  auth: "The provider refused the key. Check it in Settings.",
  "auth-or-network":
    "No answer from the provider: the key was refused, or the network or the provider's CORS policy blocked the request.",
  "rate-limit": "Too many requests for now: wait a moment.",
  overloaded: "The provider is overloaded right now.",
  "context-length": "This is more than the model can read at once.",
  "invalid-request": "The provider refused the request.",
  "not-found": "The provider does not know this model. Pick another one in Settings.",
  server: "The provider ran into an error.",
  unknown: "The model call failed.",
};

/** A readable error for any failed call: what it means, then the provider's message. */
export function aiError(err: unknown, settings: LlmSettings): AiError {
  if (err instanceof AiError) return err;
  const e = describeError(err, settings.apiKey);
  const detail = e.message.trim();
  return new AiError(
    detail ? `${FAILURES[e.code]} (${detail.replace(/\.$/, "")}.)` : FAILURES[e.code],
    e.retryable,
  );
}
