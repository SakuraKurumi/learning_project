/** Your model (llm-connect's settings store), the sync with GitHub and your data. */
import { ENDPOINT_PRESETS, RESPONSE_LANGUAGES } from "llm-connect";
import { useLlmSettings } from "llm-connect/react";
import { useEffect, useRef, useState } from "react";
import { llm } from "../ai/settings";
import * as tcb from "../cloud/tcb";
import { voiceLabel, voiceRoute } from "../ai/voice";
import { dayKey } from "../data/dates";
import { applySnapshot, exportSnapshot, STORED_FOR_PAGE } from "../data/db";
import { SYNC_FILE, validRepo } from "../data/sync";
import { Button, Notice, PageTitle } from "./kit";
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
  const { settings, entries, resetAll } = useApp();
  const [saved, setSaved] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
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

      <GitHubSync />

      <BackupRestore />

      <section className="card mt-4 grid gap-3">
        <h2 className="font-semibold">你的数据</h2>
        <p className="text-sm text-stone-600 dark:text-stone-300">
          当前已保存 {entries.length} 条饮食记录，连同个人资料、目标和 AI 教练对话均存储在当前浏览器（IndexedDB）中；开启同步后也会备份到你的 GitHub 仓库。照片在估算后仅保留小缩略图。在此删除不会影响 GitHub 上的备份。
        </p>
        <div className="flex flex-wrap gap-2">
          {confirmReset ? (
            <>
              <Button
                variant="danger"
                onClick={() => void resetAll().then(() => setConfirmReset(false))}
              >
                确认删除全部数据
              </Button>
              <Button variant="ghost" onClick={() => setConfirmReset(false)}>
                取消
              </Button>
            </>
          ) : (
            <Button variant="danger" icon="trash" onClick={() => setConfirmReset(true)}>
              删除我的所有数据
            </Button>
          )}
        </div>
      </section>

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

/** 备份与恢复：全部记录导出为一个 JSON 文件，换机或误清后导入恢复。 */
function BackupRestore() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function exportBackup() {
    setBusy(true);
    setNotice(null);
    try {
      const json = JSON.stringify(await exportSnapshot());
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `爱之歌食记备份-${dayKey()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setNotice("备份文件已导出，请保存到手机或电脑的安全位置。");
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
      <h2 className="font-semibold">备份与恢复</h2>
      <p className="text-sm text-stone-600 dark:text-stone-300">
        把所有饮食记录、目标、照片和教练对话导出为一个备份文件。建议定期导出并存到安全位置；换手机或误清浏览器数据后，导入即可完整恢复。
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" busy={busy} onClick={() => void exportBackup()}>
          导出备份文件
        </Button>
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
      {notice ? <Notice tone={notice.startsWith("恢复失败") ? "error" : "info"}>{notice}</Notice> : null}
    </section>
  );
}

/** 云端账号：登录后数据自动上云，按账号隔离（换设备登录即恢复）。 */
function CloudAccount() {
  const { cloud, cloudSignIn, cloudSignOut, cloudSyncNow } = useApp();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [nickname, setNickname] = useState("");
  const [nickSaved, setNickSaved] = useState(false);
  const [nickError, setNickError] = useState<string | null>(null);
  const disabled = busy || !username.trim() || !password.trim();

  async function saveNickname() {
    if (!nickname.trim()) return;
    setBusy(true);
    setNickError(null);
    try {
      await tcb.updateNickname(nickname.trim());
      setNickSaved(true);
      setTimeout(() => setNickSaved(false), 2000);
    } catch (err) {
      setNickSaved(false);
      setNickError(err instanceof Error ? err.message : "昵称修改失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card mt-4 grid gap-3">
      <h2 className="font-semibold">云端同步（推荐）</h2>
      {cloud.user ? (
        <>
          <p className="text-sm text-stone-600 dark:text-stone-300">
            已登录 <strong>{cloud.user.username}</strong>，数据自动保存到云端；换手机或清缓存后，用同一账号登录即可恢复。
            {cloud.lastSync ? `上次同步：${new Date(cloud.lastSync).toLocaleString("zh-CN")}。` : ""}
          </p>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
            <label className="grid gap-1">
              <span className="text-xs font-medium text-stone-500 dark:text-stone-400">我的昵称</span>
              <input
                className="input"
                placeholder="给自己起个昵称"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
              />
            </label>
            <Button variant="secondary" disabled={busy || !nickname.trim()} onClick={() => void saveNickname()}>
              {nickSaved ? "已保存 ✓" : "保存昵称"}
            </Button>
          </div>
          {nickError ? <Notice tone="error">{nickError}</Notice> : null}
          <p className="text-xs text-stone-400">
            修改密码需要绑定手机或邮箱，暂时请联系群主在后台重置。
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

function GitHubSync() {
  const { sync, connectSync, disconnectSync, syncNow } = useApp();
  const [repo, setRepo] = useState("");
  const [path, setPath] = useState(SYNC_FILE);
  const [token, setToken] = useState("");
  const canConnect = validRepo(repo) && path.trim() !== "" && token.trim() !== "" && !sync.syncing;

  async function connect() {
    if (await connectSync({ repo: repo.trim(), path: path.trim(), token: token.trim() })) {
      setToken("");
    }
  }

  return (
    <section className="card mt-4 grid gap-3">
      <h2 className="font-semibold">GitHub 多设备同步</h2>
      {sync.target ? (
        <>
          <p className="text-sm text-stone-600 dark:text-stone-300">
            已同步至仓库 <span className="font-mono">{sync.target.repo}</span>，文件{" "}
            <span className="font-mono">{sync.target.path}</span>，每次修改及重新打开应用时会自动同步。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              busy={sync.syncing}
              disabled={sync.syncing}
              onClick={() => void syncNow()}
            >
              立即同步
            </Button>
            <Button variant="ghost" onClick={() => void disconnectSync()}>
              断开连接
            </Button>
            <span className="text-sm text-stone-600 dark:text-stone-300">
              {sync.syncing
                ? "同步中…"
                : sync.lastSync
                  ? `上次同步：${new Date(sync.lastSync).toLocaleString("zh-CN")}。`
                  : null}
            </span>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-stone-600 dark:text-stone-300">
            可将饮食记录、目标和对话保存在你自己的 GitHub 仓库文件中，实现跨设备同步。建议使用 <strong>私有（Private）</strong> 仓库并创建一个{" "}
            <a
              className="underline"
              href="https://github.com/settings/personal-access-tokens/new"
              target="_blank"
              rel="noreferrer"
            >
              细粒度访问令牌（Fine-grained token）
            </a>{" "}
            ，仅授予该仓库的 Contents 读写权限。令牌会在本设备加密保存，仅发送至 GitHub。
          </p>
          <label>
            <span className="label">仓库名称</span>
            <input
              className="input font-mono"
              placeholder="你的用户名/calorie-data"
              autoComplete="off"
              spellCheck={false}
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
            />
          </label>
          <label>
            <span className="label">文件路径</span>
            <input
              className="input font-mono"
              autoComplete="off"
              spellCheck={false}
              value={path}
              onChange={(e) => setPath(e.target.value)}
            />
          </label>
          <label>
            <span className="label">GitHub Token</span>
            <input
              className="input font-mono"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <div>
            <Button busy={sync.syncing} disabled={!canConnect} onClick={() => void connect()}>
              连接并同步
            </Button>
          </div>
        </>
      )}
      {sync.error ? <Notice tone="error">{sync.error}</Notice> : null}
    </section>
  );
}
