/** Your model (llm-connect's settings store), the sync with GitHub and your data. */
import { ENDPOINT_PRESETS, RESPONSE_LANGUAGES } from "llm-connect";
import { useLlmSettings } from "llm-connect/react";
import { Share } from "@capacitor/share";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { useEffect, useRef, useState } from "react";
import { llm } from "../ai/settings";
import * as tcb from "../cloud/tcb";
import { voiceLabel, voiceRoute } from "../ai/voice";
import { dayKey } from "../data/dates";
import { applySnapshot, exportSnapshot, STORED_FOR_PAGE } from "../data/db";
import { type Entry } from "../data/model";
import { entryTotals } from "../data/stats";
import { Button, Icon, Notice, PageTitle } from "./kit";
import { useApp } from "./state";
import { applyTheme, getTheme, THEMES, type Theme } from "./theme";

const TEST_REASONS: Record<string, string> = {
  auth: "API Key 被拒绝，请检查是否填写正确。",
  cors: "Key 被拒绝或网络跨域受限：未收到有效响应。",
  http: "服务商返回了错误。",
  timeout: "连接超时，服务商未及时响应。",
  config: "配置不完整：缺少 API Key、模型或接口地址。",
  insecure: "仅允许在本地（localhost）使用明文 http。",
};

/** 背景主题：改的是全局颜色变量，点选即时生效。 */
function AppearanceSection() {
  const [theme, setTheme] = useState<Theme>(() => getTheme());
  return (
    <section className="card grid gap-3">
      <h2 className="font-semibold">外观</h2>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(THEMES) as Theme[]).map((t) => (
          <button
            key={t}
            type="button"
            className="chip"
            aria-pressed={theme === t}
            onClick={() => {
              setTheme(t);
              applyTheme(t);
            }}
          >
            {THEMES[t]}
          </button>
        ))}
      </div>
      <p className="text-xs text-stone-500 dark:text-stone-400">
        护眼米黄、护眼绿适合晚上或觉得白底晃眼时用；跟随系统会随手机深浅色模式自动切换。
      </p>
    </section>
  );
}

export function Settings() {
  const state = useLlmSettings(llm);
  const { settings } = useApp();
  const [saved, setSaved] = useState<string | null>(null);
  const d = state.draft;

  useEffect(() => {
    void llm.load().then(() => llm.open());
  }, []);

  async function save() {
    const r = await llm.save();
    setSaved(
      r.ok
        ? r.persisted
          ? "已保存。"
          : STORED_FOR_PAGE
        : r.reason === "incomplete"
          ? "请先选择模型并填写 API Key。"
          : r.reason === "insecure-endpoint"
            ? "仅允许 localhost 使用明文 http。"
            : "接口地址（URL）格式无效。",
    );
  }

  const models = state.models.slice(0, 200);
  const vision = (input?: string[]) => (input ? input.includes("image") : undefined);

  return (
    <>
      <PageTitle
        title="设置"
        subtitle="自带大模型 API Key，所有请求直接从浏览器发往你的模型服务商，不经过任何第三方服务器。"
      />

      <AppearanceSection />

      <section className="card mt-4 grid gap-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">AI 模型</h2>
          <div
            className="grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-stone-100 p-1 text-sm whitespace-nowrap dark:bg-stone-800"
            role="tablist"
          >
            {[false, true].map((custom) => (
              <button
                key={String(custom)}
                type="button"
                role="tab"
                aria-selected={d.custom === custom}
                onClick={() => llm.toggleCustom(custom)}
                className={`rounded-lg px-3 py-1 font-medium ${d.custom === custom ? "bg-white shadow-sm dark:bg-brand-900/70 dark:text-brand-200" : "text-stone-500"}`}
              >
                {custom ? "本地 / 自定义接口" : "内置服务商"}
              </button>
            ))}
          </div>
        </div>

        {d.custom ? (
          <>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="chip"
                aria-pressed={d.customEndpoint === "https://ark.cn-beijing.volces.com/api/v3"}
                onClick={() => {
                  llm.setEndpoint("https://ark.cn-beijing.volces.com/api/v3");
                  llm.setCustomModel("doubao-seed-2-1-lite-260915");
                  llm.setLanguage("zh");
                }}
              >
                豆包（火山方舟）
              </button>
              {Object.values(ENDPOINT_PRESETS).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="chip"
                  aria-pressed={d.customEndpoint === p.endpoint}
                  onClick={() => llm.applyPreset(p)}
                >
                  {p.name}
                </button>
              ))}
            </div>
            <label>
              <span className="label">接口地址（兼容 OpenAI 格式）</span>
              <input
                className="input"
                placeholder="http://localhost:11434/v1"
                value={d.customEndpoint}
                onChange={(e) => llm.setEndpoint(e.target.value)}
              />
            </label>
            <label>
              <span className="label">模型名称</span>
              <input
                className="input"
                placeholder="llama3.2-vision"
                value={d.customModel}
                onChange={(e) => llm.setCustomModel(e.target.value)}
              />
            </label>
          </>
        ) : (
          <>
            <label>
              <span className="label">服务商</span>
              <select
                className="input"
                value={d.providerId}
                onChange={(e) => llm.selectProvider(e.target.value)}
                disabled={state.catalogStatus === "loading"}
              >
                {state.catalogStatus === "loading" ? <option>正在加载模型目录…</option> : null}
                <optgroup label="推荐">
                  {state.providers.recommended.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="其他">
                  {state.providers.others.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            {state.catalogStatus === "error" ? (
              <Notice tone="error">
                无法加载模型目录。{" "}
                <button type="button" className="underline" onClick={() => llm.retryCatalog()}>
                  重试
                </button>
              </Notice>
            ) : null}
            <div>
              <label>
                <span className="label">模型</span>
                <input
                  className="input mb-2"
                  placeholder="搜索模型…"
                  value={state.search}
                  onChange={(e) => llm.setSearch(e.target.value)}
                />
              </label>
              <div
                className="max-h-56 overflow-y-auto rounded-xl border border-stone-200 dark:border-stone-800"
                role="listbox"
                aria-label="模型列表"
              >
                {models.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="option"
                    aria-selected={d.model === m.id}
                    onClick={() => llm.selectModel(m.id)}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition ${
                      d.model === m.id
                        ? "bg-brand-50 font-semibold text-brand-900 dark:bg-brand-900/40 dark:text-brand-100"
                        : "hover:bg-stone-50 dark:hover:bg-stone-800"
                    }`}
                  >
                    <span className="truncate">
                      {m.name}
                      {state.recommendedModel?.id === m.id ? (
                        <span className="ml-2 text-xs text-brand-700 dark:text-brand-400">
                          推荐
                        </span>
                      ) : null}
                    </span>
                    {vision(m.input) ? (
                      <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                        支持识图
                      </span>
                    ) : null}
                  </button>
                ))}
                {models.length === 0 ? (
                  <p className="px-3 py-2 text-sm text-stone-500">没有匹配的模型。</p>
                ) : null}
              </div>
            </div>
          </>
        )}

        <label>
          <span className="label">API Key{d.custom ? "（本地服务可留空）" : ""}</span>
          <input
            className="input font-mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={state.apiKey}
            onChange={(e) => llm.setApiKey(e.target.value)}
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-brand-600"
            checked={d.rememberKey}
            onChange={(e) => llm.setRememberKey(e.target.checked)}
          />
          在本设备记住 API Key（加密保存）。不勾选则关闭标签页后自动清除。
        </label>

        <label>
          <span className="label">AI 回复语言</span>
          <select
            className="input"
            value={d.language}
            onChange={(e) => llm.setLanguage(e.target.value)}
          >
            {RESPONSE_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void save()} disabled={!state.canSave}>
            保存
          </Button>
          <Button
            variant="secondary"
            busy={state.testing}
            disabled={!state.canTest}
            onClick={() => void llm.test()}
          >
            测试连接
          </Button>
          <Button
            variant="ghost"
            onClick={() => void llm.clear().then(() => setSaved("已清除设置。"))}
          >
            清除配置
          </Button>
          {saved ? (
            <span className="text-sm text-stone-600 dark:text-stone-300">{saved}</span>
          ) : null}
        </div>
        {state.testResult ? (
          state.testResult.ok ? (
            <Notice>
              连接成功
              {state.testResult.modelCount
                ? ` · 检测到 ${state.testResult.modelCount} 个可用模型`
                : ""}
              。
            </Notice>
          ) : (
            <Notice tone="error">
              {TEST_REASONS[state.testResult.reason] ?? "连接测试失败。"}
              {state.testResult.message ? ` ${state.testResult.message}` : ""}
            </Notice>
          )
        ) : null}
        {settings ? (
          <p className="text-xs text-stone-500">
            照片和语音会直接发往你的模型。语音说明：{voiceLabel(voiceRoute(settings))}
          </p>
        ) : null}
      </section>

      <CloudAccount />

      <DataBackup />

      <p className="mt-6 text-center text-xs text-stone-400">
        开源项目 ·{" "}
        <a
          className="underline"
          href="https://github.com/maxgfr/calorie-ai-tracker"
          target="_blank"
          rel="noreferrer"
        >
          github.com/maxgfr/calorie-ai-tracker
        </a>
      </p>
    </>
  );
}

/** 数据与备份：导出下拉框（图文/Excel/CSV/JSON 备份）、恢复、删除本机数据。 */
function DataBackup() {
  const { entries, resetAll, cloud } = useApp();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [exportKind, setExportKind] = useState("");
  const [nick, setNick] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  // 文件名带上当前用户昵称：群里转发导出文件时一眼看出是谁的
  useEffect(() => {
    tcb
      .fetchMe()
      .then((i) =>
        setNick((i?.nickname || cloud.user?.username || "").replace(/[\\/:*?"<>|]/g, "").trim()),
      )
      .catch(() => {});
  }, [cloud.user]);

  /** 导出文件名：爱之歌食记<内容>-<昵称>-<日期>.<后缀>（未登录时无昵称段）。 */
  const fname = (kind: string, ext: string) =>
    `爱之歌食记${kind}${nick ? "-" + nick : ""}-${dayKey()}.${ext}`;

  function download(data: Blob, name: string) {
    const url = URL.createObjectURL(data);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  /**
   * 导出统一出口：手机 APP 的 WebView 没有下载管理器（a.download 会被静默忽略），
   * 改为「文件写入缓存目录 → 调起系统分享面板」（可发微信/保存到文件）；浏览器保持下载行为。
   * 注意：分享插件的 url 参数只支持 file:/http:，data: 会被拒——必须先落盘再分享文件。
   * @param text 文本内容（csv/json）；@param base64 二进制内容（xlsx），两者给其一。
   */
  async function exportOut(
    data: { text?: string; base64?: string },
    mime: string,
    name: string,
    okMsg: string,
  ) {
    const isNative = !!(
      window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }
    ).Capacitor?.isNativePlatform?.();
    if (isNative) {
      setNotice("正在打开系统分享：可发到微信文件传输助手，或保存到手机文件。");
      try {
        const written = await Filesystem.writeFile({
          path: name,
          data: data.base64 ?? data.text ?? "",
          // 二进制内容传 base64（不传 encoding 即按 base64 解码写入）；文本按 UTF-8
          ...(data.base64 ? {} : { encoding: Encoding.UTF8 }),
          directory: Directory.Cache,
          recursive: true,
        });
        await Share.share({ title: name, files: [written.uri], dialogTitle: "导出数据" });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setNotice(/cancel/i.test(msg) ? "已取消分享。" : `分享失败：${msg}`);
      }
      return;
    }
    download(
      data.base64
        ? new Blob([Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0))], { type: mime })
        : new Blob([data.text ?? ""], { type: mime }),
      name,
    );
    setNotice(okMsg);
  }

  /** CSV 单元格转义：含逗号/引号/换行时包引号。 */
  const csvCell = (v: string | number) => {
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };

  /** 表格行（CSV 与 xlsx 共用）：日期、时间、餐别、菜名、热量、三大营养素、备注。 */
  function tableRows(): (string | number)[][] {
    const meals: Record<Entry["mealType"], string> = {
      breakfast: "早餐",
      lunch: "午餐",
      dinner: "晚餐",
      snack: "加餐/零食",
    };
    return [...entries]
      .sort((a, b) => a.date.localeCompare(b.date) || a.time - b.time)
      .map((e) => {
        const t = entryTotals(e);
        return [
          e.date,
          new Date(e.time).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }),
          meals[e.mealType],
          e.title,
          Math.round(t.kcal),
          Math.round(t.protein),
          Math.round(t.carbs),
          Math.round(t.fat),
          e.notes ?? "",
        ];
      });
  }

  async function exportCsv() {
    const head = "日期,时间,餐别,菜名,热量(千卡),蛋白质(g),碳水(g),脂肪(g),备注";
    const csv =
      "\uFEFF" +
      [head, ...tableRows().map((r) => r.map(csvCell).join(","))].join("\r\n");
    await exportOut(
      { text: csv },
      "text/csv;charset=utf-8",
      fname("记录", "csv"),
      "表格已导出，微信里收到后可直接用腾讯文档 / WPS 打开。",
    );
  }

  /** 真 Excel 工作簿：手机/微信点开直接进表格，不需要另选打开方式。 */
  async function exportXlsx() {
    setBusy(true);
    setNotice(null);
    try {
      const XLSX = await import("xlsx");
      const head = ["日期", "时间", "餐别", "菜名", "热量(千卡)", "蛋白质(g)", "碳水(g)", "脂肪(g)", "备注"];
      const sheet = XLSX.utils.aoa_to_sheet([head, ...tableRows()]);
      sheet["!cols"] = [{ wch: 12 }, { wch: 9 }, { wch: 10 }, { wch: 24 }, { wch: 11 }, { wch: 9 }, { wch: 9 }, { wch: 9 }, { wch: 28 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, sheet, "饮食记录");
      const base64 = XLSX.write(wb, { bookType: "xlsx", type: "base64" });
      await exportOut(
        { base64 },
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        fname("记录", "xlsx"),
        "Excel 表格已导出。",
      );
    } catch {
      setNotice("导出失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  async function exportBackup() {
    setBusy(true);
    setNotice(null);
    try {
      const json = JSON.stringify(await exportSnapshot());
      await exportOut(
        { text: json },
        "application/json",
        fname("备份", "json"),
        "备份文件已导出，请保存到手机或电脑的安全位置。",
      );
    } catch {
      setNotice("导出失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  /** 图文报表：单文件 HTML，照片内嵌（data URL），手机/微信点开直接看。 */
  async function exportHtmlReport() {
    setBusy(true);
    setNotice(null);
    try {
      const snap = await exportSnapshot();
      const meals: Record<Entry["mealType"], string> = {
        breakfast: "早餐",
        lunch: "午餐",
        dinner: "晚餐",
        snack: "加餐/零食",
      };
      const esc = (s: string) =>
        s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
      const sorted = [...snap.entries].sort(
        (a, b) => b.date.localeCompare(a.date) || b.time - a.time,
      );
      const cards = sorted
        .map((e) => {
          const kcal = Math.round(e.items.reduce((s, i) => s + i.kcal, 0));
          const p = Math.round(e.items.reduce((s, i) => s + i.protein, 0));
          const c = Math.round(e.items.reduce((s, i) => s + i.carbs, 0));
          const f = Math.round(e.items.reduce((s, i) => s + i.fat, 0));
          const items = e.items.map((i) => esc(`${i.name} ${i.quantity}`.trim())).join("、");
          const wd = "周" + "日一二三四五六"[new Date(`${e.date}T12:00:00`).getDay()];
          const photos = [e.photo, ...(e.photos ?? [])].filter(Boolean);
          return `<div class="card">
  <div class="head"><span class="title">${esc(e.title)}</span><span class="kcal">${kcal} 千卡</span></div>
  <div class="meta">${esc(e.date)} ${wd} · ${meals[e.mealType]}${e.notes ? " · 有备注" : ""}</div>
  ${items ? `<div class="items">${items}</div>` : ""}
  <div class="macros">蛋白 <b>${p}g</b> · 碳水 <b>${c}g</b> · 脂肪 <b>${f}g</b></div>
  ${e.notes ? `<div class="notes">${esc(e.notes)}</div>` : ""}
  ${photos.map((u) => `<img src="${u}" alt="${esc(e.title)}">`).join("\n  ")}
</div>`;
        })
        .join("\n");
      const range = sorted.length
        ? `${sorted[sorted.length - 1]?.date} ~ ${sorted[0]?.date}`
        : "暂无记录";
      const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>爱之歌·食记 图文报表</title><style>
body{margin:0;padding:16px;background:#f6f3ec;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1c1917;}
.wrap{max-width:640px;margin:0 auto;}
h1{font-size:20px;margin:0 0 2px;} .sub{color:#78716c;font-size:13px;margin-bottom:16px;}
.card{background:#fff;border:1px solid #e7e0d2;border-radius:14px;padding:14px;margin-bottom:12px;}
.head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;}
.title{font-weight:600;} .kcal{color:#c2410c;font-weight:700;white-space:nowrap;}
.meta{color:#78716c;font-size:12px;margin-top:2px;} .items{margin-top:6px;font-size:13px;color:#57534e;}
.macros{color:#78716c;font-size:12px;margin-top:6px;} .macros b{color:#1c1917;}
.notes{margin-top:8px;font-size:13px;color:#57534e;background:#faf7ef;border-radius:8px;padding:8px;}
img{width:100%;border-radius:10px;margin-top:10px;display:block;}
.empty{text-align:center;color:#78716c;padding:40px 0;}
</style></head><body><div class="wrap">
<h1>🥣 爱之歌·食记 图文报表</h1>
<div class="sub">${range} · 共 ${sorted.length} 条记录 · 含照片 ${sorted.reduce((n, e) => n + 1 * (e.photo ? 1 : 0) + (e.photos?.length ?? 0), 0)} 张 · 由应用导出，此文件可离线查看</div>
${cards || '<div class="empty">还没有记录</div>'}
</div></body></html>`;
      await exportOut(
        { text: html },
        "text/html;charset=utf-8",
        fname("图文报表", "html"),
        "图文报表已导出：手机/微信里点开即可查看记录和照片。",
      );
    } catch {
      setNotice("导出失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  async function importBackup(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setNotice(null);
    try {
      const snapshot = JSON.parse(await file.text());
      if (snapshot?.app !== "calorie-ai-tracker" || !Array.isArray(snapshot.entries)) {
        throw new Error("bad file");
      }
      await applySnapshot(snapshot);
      // 写入后整体重载，让各页面读到恢复后的数据。
      location.reload();
    } catch {
      setBusy(false);
      setNotice("恢复失败：请确认选择的是本应用导出的备份文件。");
    }
  }

  return (
    <section className="card mt-4 grid gap-3">
      <h2 className="font-semibold">数据与备份</h2>
      <p className="text-sm text-stone-600 dark:text-stone-300">
        记录、个人资料和目标存在云端账号里（登录时自动同步），本机同时保留一份离线可用，当前共{" "}
        {entries.length} 条饮食记录。下面的删除只清空本机数据，云端不受影响，重新登录会自动恢复。
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {/* 导出格式下拉框：选中即下载 */}
        <div className="relative">
          <select
            className="w-40 appearance-none rounded-xl border border-stone-300 bg-white py-2 pl-3 pr-9 text-sm text-stone-900 outline-none transition-colors duration-150 hover:border-stone-400 focus:border-brand-500 disabled:opacity-50 dark:border-white/15 dark:bg-[#17171a] dark:text-stone-100"
            value={exportKind}
            disabled={busy}
            onChange={(e) => {
              const v = e.target.value;
              setExportKind("");
              if (v === "html") void exportHtmlReport();
              if (v === "xlsx") void exportXlsx();
              if (v === "csv") void exportCsv();
              if (v === "json") void exportBackup();
            }}
          >
            <option value="" disabled>
              导出数据
            </option>
            <option value="html">图文报表 HTML（含照片）</option>
            <option value="xlsx">Excel 表格 xlsx</option>
            <option value="csv">记录表格 CSV</option>
            <option value="json">完整备份 JSON（含照片，恢复用）</option>
          </select>
          <Icon
            name="down"
            className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-stone-400"
          />
        </div>
        <Button variant="secondary" disabled={busy} onClick={() => fileInput.current?.click()}>
          从备份文件恢复
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            void importBackup(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      <p className="text-xs text-stone-500 dark:text-stone-400">
        图文报表=手机直接看记录和照片；Excel/CSV=纯数据表格（不含照片）；JSON 备份=换手机完整恢复（含照片）。
      </p>
      {confirmReset ? (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="danger"
            onClick={() => void resetAll().then(() => setConfirmReset(false))}
          >
            确认删除本机数据
          </Button>
          <Button variant="ghost" onClick={() => setConfirmReset(false)}>
            取消
          </Button>
        </div>
      ) : (
        <div>
          <Button variant="danger" icon="trash" onClick={() => setConfirmReset(true)}>
            删除本机数据
          </Button>
        </div>
      )}
      {notice ? <Notice tone={notice.startsWith("恢复失败") ? "error" : "info"}>{notice}</Notice> : null}
    </section>
  );
}

/** 云端账号：登录后数据自动上云，按账号隔离（换设备登录即恢复）。昵称在个人资料弹窗（点头像）里改。 */
function CloudAccount() {
  const { cloud, cloudSignIn, cloudSignOut, cloudSyncNow } = useApp();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const disabled = busy || !username.trim() || !password.trim();

  return (
    <section className="card mt-4 grid gap-3">
      <h2 className="font-semibold">云端同步（推荐）</h2>
      {cloud.user ? (
        <>
          <p className="text-sm text-stone-600 dark:text-stone-300">
            已登录 <strong>{cloud.user.username}</strong>，数据自动保存到云端；换手机或清缓存后，用同一账号登录即可恢复。
            {cloud.lastSync ? `上次同步：${new Date(cloud.lastSync).toLocaleString("zh-CN")}。` : ""}
          </p>
          <p className="text-xs text-stone-400">
            改昵称点首页头像即可；修改密码需要绑定手机或邮箱，暂时请联系群主在后台重置。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              busy={cloud.syncing}
              onClick={() => void cloudSyncNow()}
            >
              立即同步
            </Button>
            <Button variant="ghost" disabled={cloud.syncing} onClick={() => void cloudSignOut()}>
              退出登录
            </Button>
          </div>
          {cloud.error ? <Notice tone="error">同步出错：{cloud.error}</Notice> : null}
        </>
      ) : (
        <>
          {cloud.localMode ? (
            <Notice>
              当前未登录（本地模式）：记录只保存在本机浏览器。登录后本地记录会自动合并上传云端。
            </Notice>
          ) : null}
          <p className="text-sm text-stone-600 dark:text-stone-300">
            登录后数据自动保存到云端，换手机、清缓存都不怕。账号请联系群主创建。
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              className="input"
              placeholder="用户名"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
            <input
              className="input"
              type="password"
              placeholder="密码"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              busy={busy}
              disabled={disabled}
              onClick={() => {
                setBusy(true);
                void cloudSignIn(username.trim(), password).finally(() => setBusy(false));
              }}
            >
              登录并启用云同步
            </Button>
          </div>
          {cloud.error ? <Notice tone="error">{cloud.error}</Notice> : null}
        </>
      )}
    </section>
  );
}
