/**
 * ai-proxy：把 OpenAI 兼容的对话请求转发到火山方舟（Ark），服务端持有 Key。
 * - 请求方只带一个占位 Authorization；真正的 Ark Key 在函数环境变量 ARK_API_KEY 里。
 * - 为豆包注入 thinking:{type:"disabled"}（原客户端 arkFetch 的职责搬到服务端）。
 * - stream:true 时把 Ark 的 SSE 原样流式透传（AI 教练打字机效果不受影响）。
 * - 无第三方依赖：原生 http/https + global fetch（Node 20）。
 */
const http = require("http");
const https = require("https");

const ARK_ENDPOINT = process.env.ARK_ENDPOINT || "https://ark.cn-beijing.volces.com/api/v3";
const ARK_API_KEY = process.env.ARK_API_KEY || "";

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => resolve(raw));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    // 健康检查（网关/部署探活）
    if (req.method === "GET" && (req.url === "/health" || req.url === "/")) {
      return sendJson(res, 200, { ok: true, proxy: "ai-proxy" });
    }
    if (req.method !== "POST") {
      return sendJson(res, 405, { error: "POST only" });
    }
    if (!ARK_API_KEY) {
      return sendJson(res, 500, { error: "Server misconfigured: ARK_API_KEY missing" });
    }

    const raw = await readBody(req);
    let body;
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return sendJson(res, 400, { error: "Invalid JSON body" });
    }

    // 豆包：关闭深度思考（原客户端逻辑搬到服务端）
    if (body && typeof body === "object" && Array.isArray(body.messages) && !("thinking" in body)) {
      body.thinking = { type: "disabled" };
    }

    // 网关剥掉 /ai-proxy 前缀后函数收到 "/"：归一化到 chat/completions
    const path = !req.url || req.url === "/" ? "/chat/completions" : req.url;
    const target = new URL(ARK_ENDPOINT + path);
    const payload = JSON.stringify(body);
    const upstream = await new Promise((resolve, reject) => {
      const r = https.request(
        target,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
            Authorization: `Bearer ${ARK_API_KEY}`,
            Accept: body.stream ? "text/event-stream" : "application/json",
          },
        },
        resolve,
      );
      r.on("error", reject);
      r.write(payload);
      r.end();
    });

    // 上游错误：读出 JSON 错误体转述
    if (upstream.statusCode >= 400) {
      let text = "";
      for await (const c of upstream) text += c;
      let msg = `Upstream ${upstream.statusCode}`;
      try {
        msg = JSON.parse(text)?.error?.message || msg;
      } catch {}
      return sendJson(res, 502, { error: msg });
    }

    // 成功：按上游 content-type 透传（SSE 流式 / JSON 均支持）
    const headers = { "Content-Type": upstream.headers["content-type"] || "application/json" };
    if (body.stream) headers["Cache-Control"] = "no-cache";
    res.writeHead(upstream.statusCode || 200, headers);
    for await (const c of upstream) res.write(c);
    res.end();
  } catch (err) {
    if (!res.headersSent) sendJson(res, 500, { error: err?.message || "proxy error" });
    else res.end();
  }
});

server.listen(9000);
