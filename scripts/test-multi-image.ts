/**
 * 一次性验证：analyzeMeal 的多图输入（主图 + images[]）能否被豆包（Ark,
 * OpenAI 兼容协议）正常接受并返回合并估算。运行：npx -y tsx scripts/test-multi-image.ts
 * 密钥从 .env.local 读取，本脚本不含密钥、可入库。
 */
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { createOpenAI } from "@ai-sdk/openai";
import { analyzeMeal } from "../src/ai/meal";

const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);

// 无依赖手写纯色 PNG（豆包要求图片 ≥14px，1×1 JPEG 不合格）
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, data.length);
  const t = new TextEncoder().encode(type);
  const crc = new Uint8Array(4);
  new DataView(crc.buffer).setUint32(0, crc32(new Uint8Array([...t, ...data])));
  return new Uint8Array([...len, ...t, ...data, ...crc]);
}
function solidPng(w: number, h: number, rgb: [number, number, number]): Uint8Array {
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, w);
  new DataView(ihdr.buffer).setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = new Uint8Array(w * 3 + 1);
  for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  const raw = new Uint8Array(h * row.length);
  for (let y = 0; y < h; y++) raw.set(row, y * row.length);
  return new Uint8Array([
    ...new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    ...chunk("IHDR", ihdr),
    ...chunk("IDAT", deflateSync(raw)),
    ...chunk("IEND", new Uint8Array(0)),
  ]);
}
const img = (rgb: [number, number, number]) => ({
  data: solidPng(32, 32, rgb),
  mediaType: "image/png",
});

const settings = {
  customEndpoint: env.VITE_DEFAULT_ENDPOINT,
  customModel: env.VITE_DEFAULT_MODEL,
  apiKey: env.VITE_DEFAULT_API_KEY,
  language: "zh",
};

const ctx = {
  settings,
  capabilities: { vision: true, pdf: false, audio: false, video: false, tools: false, webSearch: null },
  // 走云端 ai-proxy 代理（与线上一致）：Key 在函数环境变量里
  model: createOpenAI({ apiKey: "proxy", baseURL: env.VITE_AI_PROXY_URL }).chat(
    env.VITE_DEFAULT_MODEL,
  ),
};

const answer = await analyzeMeal(
  ctx as never,
  {
    image: img([134, 180, 110]),
    images: [img([220, 150, 60])],
    mealType: "dinner",
    now: new Date(),
  },
);

console.log("=== 多图估算返回 ===");
console.log(JSON.stringify(answer, null, 2));
