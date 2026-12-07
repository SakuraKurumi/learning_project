/**
 * 模型设置：只用「接口地址 + 模型名 + Key」这一种方式（OpenAI 兼容接口）。
 * 底层仍是 llm-connect 的设置仓库：Key 在本机加密保存、带一次连接测试。
 * 它自带的国外模型目录（models.dev / OpenRouter）已经关掉——不再联网拉清单，也不带 models.json。
 */
import {
  type Capabilities,
  createLlmSettingsStore,
  type EndpointPreset,
  isConfigured,
  type LlmSettings,
  modelIdOf,
  providerKindOf,
  resolveCapabilities,
  secureStorage,
} from "llm-connect";
import { AI_PROXY_URL } from "./ark";

/** 空的模型目录：设置页不再有「内置服务商」下拉框。 */
const NO_CATALOG = async () => ({});

export const llm = createLlmSettingsStore({
  catalog: NO_CATALOG,
  storage: secureStorage({ prefsKey: "calorie-ai-settings", dbName: "calorie-ai-secrets" }),
});

const DEFAULT_ENDPOINT = import.meta.env.VITE_DEFAULT_ENDPOINT as string | undefined;
const DEFAULT_MODEL = import.meta.env.VITE_DEFAULT_MODEL as string | undefined;

/** 国内厂商预设：帮人填好接口地址和支持识图的模型名，之后可以自己改。 */
export interface VendorPreset extends EndpointPreset {
  model: string;
  /** 选中时把 Key 换成这个值（只有默认豆包用：走云端代理的占位值）。 */
  apiKey?: string;
}

export const VENDOR_PRESETS: VendorPreset[] = [
  ...(DEFAULT_ENDPOINT && DEFAULT_MODEL && AI_PROXY_URL
    ? [
        {
          id: "doubao-proxy",
          name: "豆包（默认，不用填 Key）",
          endpoint: DEFAULT_ENDPOINT,
          model: DEFAULT_MODEL,
          apiKey: "proxy",
        },
      ]
    : []),
  {
    id: "doubao",
    name: "豆包（自己的 Key）",
    endpoint: "https://ark.cn-beijing.volces.com/api/v3",
    model: "doubao-seed-2-1-lite-260915",
  },
  {
    id: "qwen",
    name: "通义千问",
    endpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen3.8-flash",
  },
  { id: "kimi", name: "Kimi", endpoint: "https://api.moonshot.cn/v1", model: "kimi-k3.1-pro" },
  {
    id: "glm",
    name: "智谱 GLM",
    endpoint: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-5.3-flash",
  },
];

/** 把表单填成默认配置：豆包 + 云端代理（真实 Key 只在云函数里，前端用占位值）。 */
function applyDefault(): void {
  llm.open();
  llm.toggleCustom(true);
  llm.setEndpoint(DEFAULT_ENDPOINT ?? "");
  llm.setCustomModel(DEFAULT_MODEL ?? "");
  llm.setApiKey("proxy");
  llm.setRememberKey(true);
  llm.setLanguage("zh");
}

let loaded: Promise<unknown> | null = null;
export function loadLlmSettings(): Promise<unknown> {
  loaded ??= llm
    .load()
    .then(async () => {
      if (!DEFAULT_ENDPOINT || !DEFAULT_MODEL || !AI_PROXY_URL) return;
      const s = llm.getState().saved;
      // 新用户：默认配置，打开就能用
      if (!s) {
        applyDefault();
        await llm.save();
        return;
      }
      // 旧版「内置服务商」存的配置：模型目录已经去掉，换成默认的豆包
      if (!s.customEndpoint || !s.customModel) {
        applyDefault();
        await llm.save();
        return;
      }
      // 迁移：更早的版本把真实 Key 存在本地设置里，现在 Key 在云端代理——清掉它
      if (s.customEndpoint === DEFAULT_ENDPOINT && s.apiKey?.startsWith("ark-")) {
        llm.open();
        llm.setApiKey("proxy");
        await llm.save();
      }
    })
    .catch(() => null);
  return loaded;
}

/** The saved settings, when they can call a model. */
export function savedSettings(): LlmSettings | null {
  const saved = llm.getState().saved;
  return saved && isConfigured(saved) ? (saved as LlmSettings) : null;
}

/** What the model takes. 没有模型目录可查，识图能力按支持处理（国内主流模型都支持）。 */
export function capabilitiesOf(settings: LlmSettings): Capabilities {
  const caps = resolveCapabilities({
    kind: providerKindOf(settings),
    modelId: modelIdOf(settings),
  });
  return caps.vision ? caps : { ...caps, vision: true };
}

export function modelLabel(settings: LlmSettings | null): string {
  if (!settings) return "No model";
  if (settings.customEndpoint) return settings.customModel || "自定义接口";
  return settings.providerName ?? settings.providerId ?? settings.model;
}
