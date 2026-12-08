/**
 * Relative paths (the site lives under /calorie-ai-tracker/) and a CSP
 * injected into the built page.
 *
 * The CSP lets the page call any https API (your AI provider) and local model
 * servers, and nothing else. It is left out of the dev server, whose hot reload needs inline scripts.
 */
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * 国外服务商的 SDK 已经卸载，所有接口都走 @ai-sdk/openai。llm-connect 里还留着按需加载它们的入口，
 * 这里指到占位模块，开发预打包和正式打包才不会因为找不到包而失败。
 */
const UNINSTALLED_SDK = fileURLToPath(
  new URL("./src/ai/uninstalled-providers.ts", import.meta.url),
);

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:* data: blob:",
  // img 要放行 https：照片仓库在网关域名上（tcloudbasegateway.com），
  // 不放行的话页面里所有仓库照片都会被浏览器静默拦下（2026-12-08 修的线上问题）
  "img-src 'self' blob: data: https:",
  "media-src 'self' blob:",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const DESCRIPTION =
  "AI calorie tracker that runs in your browser: log meals by text, photo or voice, follow your week against your goals, ask an AI coach. Bring your own model; your data stays on your device.";

/** The CSP and the page's meta tags, in the build only. */
function head(): Plugin {
  return {
    name: "head",
    apply: "build",
    transformIndexHtml(html) {
      const tags = [
        `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
        `<meta name="referrer" content="no-referrer" />`,
        `<meta name="description" content="${DESCRIPTION}" />`,
        `<meta property="og:title" content="calorie-ai-tracker" />`,
        `<meta property="og:description" content="${DESCRIPTION}" />`,
      ].join("\n    ");
      const charset = '<meta charset="UTF-8" />';
      return html.replace(charset, `${charset}\n    ${tags}`);
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), head()],
  resolve: {
    alias: {
      "@ai-sdk/anthropic": UNINSTALLED_SDK,
      "@ai-sdk/google": UNINSTALLED_SDK,
      "@ai-sdk/mistral": UNINSTALLED_SDK,
      "@ai-sdk/openai-compatible": UNINSTALLED_SDK,
    },
  },
  // 提前打包 Capacitor 桥（手机壳里检测原生环境/调起分享用），避免开发时首次 import 触发二次优化
  optimizeDeps: { include: ["@capacitor/core", "@capacitor/share"] },
  build: { target: "es2023", chunkSizeWarningLimit: 2000 },
  // Its own port, so a preview from another project is never mistaken for this one.
  preview: { port: 4317, strictPort: true },
});
