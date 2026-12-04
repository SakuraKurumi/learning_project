/**
 * Bring-your-own-model settings, from llm-connect: the catalog built live from
 * llm-models (models.json as the offline fallback), the key encrypted at rest
 * under a non-extractable WebCrypto key, a free connection test.
 */
import {
  createLlmSettingsStore,
  isConfigured,
  type LlmSettings,
  liveCatalog,
  providerKindOf,
  resolveCapabilities,
  type SlimModel,
  secureStorage,
} from "llm-connect";

export const llm = createLlmSettingsStore({
  catalog: liveCatalog({
    fallbackUrl: "./models.json",
    required: ["openai", "anthropic", "google"],
  }),
  storage: secureStorage({ prefsKey: "calorie-ai-settings", dbName: "calorie-ai-secrets" }),
});

let loaded: Promise<unknown> | null = null;
export function loadLlmSettings(): Promise<unknown> {
  loaded ??= llm
    .load()
    .then(async () => {
      const endpoint = import.meta.env.VITE_DEFAULT_ENDPOINT as string | undefined;
      const model = import.meta.env.VITE_DEFAULT_MODEL as string | undefined;
      const proxyUrl = import.meta.env.VITE_AI_PROXY_URL as string | undefined;
      if (!endpoint || !model || !proxyUrl) return;

      // 迁移：老版本把真实 Key 存在本地设置里，现在 Key 已搬到云端代理——清掉它
      if (savedSettings()) {
        const s = llm.getState().saved;
        if (s && s.customEndpoint === endpoint && s.apiKey && s.apiKey.startsWith("ark-")) {
          llm.open();
          llm.setApiKey("proxy");
          await llm.save();
        }
        return;
      }

      // 新用户默认配置：Key 不进前端，占位值由云端代理接管
      llm.open();
      llm.toggleCustom(true);
      llm.setEndpoint(endpoint);
      llm.setCustomModel(model);
      llm.setApiKey("proxy");
      llm.setRememberKey(true);
      llm.setLanguage("zh");
      await llm.save();
    })
    .catch(() => null);
  return loaded;
}

/** The saved settings, when they can call a model. */
export function savedSettings(): LlmSettings | null {
  const saved = llm.getState().saved;
  return saved && isConfigured(saved) ? (saved as LlmSettings) : null;
}

function catalogModel(settings: LlmSettings): SlimModel | undefined {
  const catalog = llm.getState().catalog;
  if (!catalog || !settings.providerId) return undefined;
  return catalog[settings.providerId]?.models[settings.model];
}

/**
 * What the model takes. A catalog entry that lists no input modalities at all
 * says nothing about images, so vision is assumed then: only an entry that
 * lists modalities without "image" rules a model out.
 */
export function capabilitiesOf(settings: LlmSettings) {
  const entry = catalogModel(settings) as (SlimModel & { input?: string[] }) | undefined;
  const caps = resolveCapabilities({
    kind: providerKindOf(settings),
    modelId: settings.model,
    ...(entry ? { catalog: entry } : {}),
  });
  const unknown = !entry?.input;
  return unknown && !caps.vision ? { ...caps, vision: true } : caps;
}

export function modelLabel(settings: LlmSettings | null): string {
  if (!settings) return "No model";
  if (settings.customEndpoint) return settings.customModel || "Custom endpoint";
  return `${settings.providerName ?? settings.providerId ?? ""} · ${catalogModel(settings)?.name ?? settings.model}`;
}
