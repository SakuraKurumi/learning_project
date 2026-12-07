/**
 * 占位模块：国外服务商的 SDK（Anthropic / Google / Mistral / OpenAI-Compatible）已经卸载，
 * 所有接口都走 @ai-sdk/openai。llm-connect 里按需加载它们的入口被打包配置（vite.config.ts 的 alias）指到这里，
 * 开发预打包和正式打包才不会因为找不到包而失败；设置页已不再提供这些服务商，运行时走不到。
 */
const gone = () => () => {
  throw new Error("This provider SDK is no longer bundled.");
};

export const createAnthropic = gone();
export const createGoogle = gone();
export const createMistral = gone();
export const createOpenAICompatible = gone();
