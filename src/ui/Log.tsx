/** Log a meal by text, photo or voice: the AI estimates it, you check it, it is saved. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { LlmSettings } from "llm-connect";
import { AiError } from "../ai/error";
import { preparePhoto } from "../ai/image";
import type { MealInput, ModelImage } from "../ai/meal";
import type { MealAnswer } from "../ai/schema";
import { NO_VOICE, toWav, transcribeVoice, voiceLabel, voiceRoute } from "../ai/voice";
import { dayKey, relativeDay } from "../data/dates";
import { NOT_STORED } from "../data/db";
import { type Entry, type EntrySource, MEAL_TYPES, type MealType, newId } from "../data/model";
import { entryTotals } from "../data/stats";
import { storedPhoto } from "../cloud/photos";
import { ConfirmDialog } from "./Confirm";
import { Button, Icon, type IconName, Notice, PageTitle } from "./kit";
import { type Draft, MealEditor } from "./MealEditor";
import { go } from "./router";
import { useApp } from "./state";
type Mode = "text" | "photo" | "voice";

const MODES: { id: Mode; label: string; icon: IconName }[] = [
  { id: "text", label: "文字描述", icon: "text" },
  { id: "photo", label: "拍照识别", icon: "camera" },
  { id: "voice", label: "语音输入", icon: "mic" },
];

const EXAMPLES = [
  "两个煎蛋、两片全麦吐司配一杯无糖拿铁",
  "一碗番茄炒蛋盖饭和一罐可乐",
  "一份鸡胸肉沙拉配油醋汁",
];

interface LogPhoto {
  model: ModelImage;
  /** 1280px 原图：保存时上传到照片仓库。 */
  file: Blob;
  thumbnail: Blob;
  url: string;
}

/** Everything on the Log screen, kept at module level so an estimate keeps
 * running in the background: leaving the page neither aborts nor loses it. */
interface LogState {
  mode: Mode;
  text: string;
  mealType: MealType | "auto";
  photo: LogPhoto | null;
  /** 附加照片（第 2 张起）：只做记录，不发给 AI。 */
  extra: LogPhoto[];
  busy: string | null;
  error: string | null;
  answer: MealAnswer | null;
  draft: Draft | null;
  source: EntrySource;
}

/** 主图 1 张 + 附加 8 张。 */
const MAX_PHOTOS = 9;

let store: LogState = {
  mode: "text",
  text: "",
  mealType: "auto",
  photo: null,
  extra: [],
  busy: null,
  error: null,
  answer: null,
  draft: null,
  source: "text",
};

const listeners = new Set<() => void>();

function setLog(patch: Partial<LogState>) {
  store = { ...store, ...patch };
  for (const l of listeners) l();
}

/** The Log screen's live state, so other views can show its background progress. */
export function useLogStore(): LogState {
  const [st, setSt] = useState<LogState>(store);
  useEffect(() => {
    const sync = () => setSt(store);
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);
  return st;
}

/** Estimates in the background; the result lands in the store either way. */
async function estimate(settings: LlmSettings, input: MealInput, from: EntrySource, day: string) {
  setLog({ error: null, busy: input.previous ? "正在修正估算…" : "正在估算热量…" });
  try {
    // AI 这一块（模型 SDK、参数校验）体积很大，按需加载：点到「开始估算 / 修正」才下载
    const { analyzeMeal } = await import("../ai/meal");
    const a = await analyzeMeal(
      { settings },
      { ...input, ...(store.mealType !== "auto" ? { mealType: store.mealType } : {}) },
      // A correction keeps its own label: the editor shows it as busy.
      input.previous ? undefined : () => setLog({ busy: "正在联网查询…" }),
    );
    if (a.heard.trim() && input.audio) setLog({ text: a.heard.trim() });
    setLog({
      answer: a,
      source: from,
      busy: null,
      draft: {
        title: a.title,
        mealType: a.mealType,
        date: store.draft?.date ?? day,
        items: a.items,
        // 备注 = 用户自己敲的字，绝不取 AI 生成的描述（2026-12-08 项目负责人定）。
        // 修正/重新估算时先保住确认面板里已打的备注，拍照页的「备注（可选）」框作补充来源
        notes: store.draft?.notes?.trim()
          ? store.draft.notes.trim()
          : from === "photo" && input.text?.trim()
            ? input.text.trim()
            : undefined,
        confidence: a.confidence,
      },
    });
  } catch (err) {
    setLog({
      busy: null,
      error: err instanceof AiError || err instanceof Error ? err.message : String(err),
    });
  }
}

/** 餐次选了「自动识别」时，按当前时段归。 */
function autoMealType(): MealType {
  const h = new Date().getHours();
  if (h < 10) return "breakfast";
  if (h < 14) return "lunch";
  if (h < 20) return "dinner";
  return "snack";
}

function useRecorder() {
  const [recording, setRecording] = useState(false);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const done = useRef<((b: Blob) => void) | null>(null);

  useEffect(
    () => () => {
      for (const t of rec.current?.stream.getTracks() ?? []) t.stop();
    },
    [],
  );

  async function start() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const r = new MediaRecorder(stream);
    chunks.current = [];
    r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    r.onstop = () => {
      for (const t of stream.getTracks()) t.stop();
      setRecording(false);
      done.current?.(new Blob(chunks.current, { type: r.mimeType }));
    };
    rec.current = r;
    r.start();
    setRecording(true);
  }

  function stop(): Promise<Blob> {
    return new Promise((resolve) => {
      done.current = resolve;
      rec.current?.stop();
    });
  }

  return { recording, start, stop };
}

export function Log({ date }: { date?: string | undefined }) {
  const { settings, saveEntry, entries, cloud } = useApp();
  const st = useLogStore();
  const recorder = useRecorder();
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const day = date ?? dayKey();
  // 未来日期兜底：正常界面不会走到这里，防止 URL 强行传入
  const future = day > dayKey();
  /** 点了「再记一次」、而且上面还有没保存的内容：正在等确认要不要覆盖的那一条旧记录 */
  const [askRelog, setAskRelog] = useState<Entry | null>(null);

  const { mode, text, mealType, photo, extra, busy, error, answer, draft, source } = st;

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setLog({ error: null });
    try {
      const p = await preparePhoto(file);
      // 没有主图先补主图；有主图则进附加图（上限见 MAX_PHOTOS）
      if (!store.photo) {
        setLog({ photo: { ...p, url: URL.createObjectURL(p.thumbnail) } });
        return;
      }
      if (store.extra.length + (store.photo ? 1 : 0) >= MAX_PHOTOS) {
        setLog({ error: `照片已达上限（最多 ${MAX_PHOTOS} 张）。` });
        return;
      }
      setLog({ extra: [...store.extra, { ...p, url: URL.createObjectURL(p.thumbnail) }] });
    } catch {
      setLog({ error: "无法读取该图片，请尝试 JPEG 或 PNG 格式。" });
    }
  }

  function removeExtra(p: LogPhoto) {
    URL.revokeObjectURL(p.url);
    setLog({ extra: store.extra.filter((x) => x !== p) });
  }

  /** 最近吃过：把旧记录的内容带进确认编辑流程，作为今天的新记录（新 ID、当前时间）。上面还有没保存的内容时先问一句。 */
  function relog(e: Entry) {
    if (draft || text.trim() || photo || extra.length) {
      setAskRelog(e);
      return;
    }
    applyRelog(e);
  }

  function applyRelog(e: Entry) {
    if (store.photo) URL.revokeObjectURL(store.photo.url);
    for (const p of store.extra) URL.revokeObjectURL(p.url);
    setLog({
      draft: {
        title: e.title,
        mealType: e.mealType,
        date: day,
        items: e.items.map((i) => ({ ...i })),
        notes: e.notes ?? "",
      },
      source: "manual",
      text: "",
      photo: null,
      extra: [],
      error: null,
      answer: null,
    });
  }

  /** 最近 3 条记录（从新到旧），供「再记一次」。 */
  const recent = useMemo(() => [...entries].sort((a, b) => b.time - a.time).slice(0, 3), [entries]);

  /** 移除主图：有附加图时第一张自动升为主图，否则回到空的拍照/相册状态。 */
  function removeMain() {
    if (store.photo) URL.revokeObjectURL(store.photo.url);
    const [first, ...rest] = store.extra;
    if (first) {
      setLog({ photo: first, extra: rest });
    } else {
      setLog({ photo: null, extra: [] });
    }
  }

  async function toggleVoice() {
    setLog({ error: null });
    if (!recorder.recording) {
      try {
        await recorder.start();
      } catch {
        setLog({ error: "无法使用麦克风，请在浏览器中允许麦克风权限，或改用文字输入。" });
      }
      return;
    }
    const audio = await recorder.stop();
    if (!settings) return;
    const route = voiceRoute(settings);
    try {
      if (route === "audio") {
        setLog({ busy: "正在处理录音…" });
        await estimate(
          settings,
          { audio: { data: await toWav(audio), mediaType: "audio/wav" } },
          "voice",
          day,
        );
      } else if (route === "transcribe") {
        setLog({ busy: "正在将语音转为文字…" });
        const said = await transcribeVoice(settings, audio);
        if (!said) throw new Error("没有识别到语音内容，请靠近麦克风再试一次。");
        setLog({ text: said });
        await estimate(settings, { text: said }, "voice", day);
      } else {
        throw new Error(NO_VOICE);
      }
    } catch (err) {
      setLog({ busy: null, error: err instanceof Error ? err.message : String(err) });
    }
  }

  async function save(d: Draft) {
    setLog({ busy: "保存中…", error: null });
    const now = Date.now();
    const id = newId();
    // 照片传照片仓库拿链接（断网/未登录退回数据链接，之后迁移再搬）
    const main =
      source === "photo" && photo ? await storedPhoto(cloud.user?.uid, id, 0, photo) : undefined;
    const extras = await Promise.all(
      (source === "photo" ? extra : []).map((p, i) => storedPhoto(cloud.user?.uid, id, i + 1, p)),
    );
    const kept = await saveEntry({
      id,
      date: d.date,
      time: d.date === dayKey() ? now : new Date(`${d.date}T12:00:00`).getTime() + (now % 1000),
      mealType: d.mealType,
      title: d.title.trim(),
      items: d.items,
      source,
      ...(text.trim() ? { input: text.trim() } : {}),
      ...(d.confidence ? { confidence: d.confidence } : {}),
      // 备注：确认面板的备注框动过就按它（清空=真的删掉）；没动过（undefined）才退回
      // 拍照页「备注（可选）」框的字（估算前后打的都算数，见 954cb9a）
      ...(d.notes !== undefined && d.notes.trim()
        ? { notes: d.notes.trim() }
        : d.notes === undefined && source === "photo" && text.trim()
          ? { notes: text.trim() }
          : {}),
      ...(main ? { photo: main } : {}),
      ...(extras.length ? { photos: extras } : {}),
    }).then(
      () => true,
      () => false,
    );
    if (!kept) {
      setLog({ busy: null, error: NOT_STORED });
      return;
    }
    if (store.photo) URL.revokeObjectURL(store.photo.url);
    for (const p of store.extra) URL.revokeObjectURL(p.url);
    setLog({
      draft: null,
      answer: null,
      busy: null,
      error: null,
      photo: null,
      extra: [],
      text: "",
      source: "text",
    });
    go({ name: "day", ...(d.date !== dayKey() ? { date: d.date } : {}) }, { replace: true });
  }

  /** 不识别直接上传：跳过大模型，按默认 500 千卡直接保存（离线模式和登录版都能用，不烧 AI 额度）。 */
  function directUpload() {
    if (!photo || busy) return;
    void save({
      title: "拍照记录",
      mealType: mealType !== "auto" ? mealType : autoMealType(),
      date: day,
      items: [{ name: "未识别餐食", quantity: "一份", kcal: 500, protein: 0, carbs: 0, fat: 0 }],
      ...(text.trim() ? { notes: text.trim() } : {}),
      confidence: "low",
    });
  }

  if (future) {
    return (
      <>
        <PageTitle title="记一餐" />
        <div className="card grid gap-3 text-center">
          <p className="font-medium">这天还没到，还不能记录。</p>
          <div className="flex justify-center">
            <Button variant="secondary" onClick={() => go({ name: "day" })}>
              回到今天
            </Button>
          </div>
        </div>
      </>
    );
  }

  if (!settings) {
    return (
      <>
        <PageTitle title="记一餐" />
        <div className="card grid gap-3">
          <p className="font-medium">请先连接 AI 模型。</p>
          <div>
            <Button onClick={() => go({ name: "settings" })} icon="gear">
              前往设置
            </Button>
          </div>
          <p className="text-sm text-stone-500">
            或者{" "}
            <button
              type="button"
              className="font-medium text-brand-700 underline dark:text-brand-400"
              onClick={() =>
                setLog({
                  draft: {
                    title: "",
                    mealType: "snack",
                    date: day,
                    items: [{ name: "", quantity: "", kcal: 0, protein: 0, carbs: 0, fat: 0 }],
                  },
                })
              }
            >
              手动录入
            </button>
            。
          </p>
        </div>
        {draft ? (
          <div className="mt-4">
            <MealEditor
              draft={draft}
              onChange={(d) => setLog({ draft: d })}
              onSave={(d) => void save(d)}
              saving={busy === "保存中…"}
            />
          </div>
        ) : null}
      </>
    );
  }

  return (
    <>
      <PageTitle title="记一餐" subtitle={day === dayKey() ? null : `记录日期：${day}`} />

      {draft ? (
        <MealEditor
          draft={draft}
          onChange={(d) => setLog({ draft: d })}
          onSave={(d) => void save(d)}
          saving={busy === "保存中…"}
          correcting={busy === "正在修正估算…"}
          onCorrect={
            answer
              ? (correction) =>
                  void estimate(
                    settings,
                    {
                      previous: toAnswer(draft, answer),
                      correction,
                      ...(photo && source === "photo"
                        ? {
                            image: photo.model,
                            ...(extra.length ? { images: extra.map((p) => p.model) } : {}),
                          }
                        : {}),
                    },
                    source,
                    day,
                  )
              : undefined
          }
          onCancel={() => setLog({ draft: null, answer: null })}
        />
      ) : (
        <div className="card grid gap-4">
          <div
            className="grid grid-cols-3 gap-1 rounded-xl bg-stone-100 p-1 dark:bg-stone-800"
            role="tablist"
          >
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={mode === m.id}
                onClick={() => setLog({ mode: m.id })}
                className={`flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition ${
                  mode === m.id
                    ? "bg-white shadow-sm dark:bg-brand-900/70 dark:text-brand-200"
                    : "text-stone-500 hover:text-stone-800 dark:hover:text-stone-200"
                }`}
              >
                <Icon name={m.icon} className="size-4" />
                {m.label}
              </button>
            ))}
          </div>

          {mode === "text" ? (
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) void estimate(settings, { text }, "text", day);
              }}
            >
              <textarea
                className="input min-h-28 resize-y text-base"
                placeholder="你吃了什么？"
                value={text}
                onChange={(e) => setLog({ text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey))
                    e.currentTarget.form?.requestSubmit();
                }}
              />
              <div className="flex flex-wrap gap-2">
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    className="chip"
                    onClick={() => setLog({ text: ex })}
                  >
                    {ex}
                  </button>
                ))}
              </div>
              <MealTypePicker value={mealType} onChange={(v) => setLog({ mealType: v })} />
              <Button type="submit" icon="spark" busy={!!busy} disabled={!text.trim()}>
                {busy ?? "开始估算"}
              </Button>
            </form>
          ) : null}

          {mode === "photo" ? (
            <div className="grid gap-3">
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void pickPhoto(e.target.files?.[0])}
              />
              <input
                ref={cameraInput}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => void pickPhoto(e.target.files?.[0])}
              />
              {photo ? (
                <>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => fileInput.current?.click()}
                      className="block w-full overflow-hidden rounded-xl"
                      aria-label="更换照片"
                    >
                      <img
                        src={photo.url}
                        alt="你的餐食"
                        className="max-h-72 w-full object-cover"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={removeMain}
                      className="absolute top-2 right-2 grid size-7 place-items-center rounded-full bg-stone-900/80 text-sm text-white transition hover:bg-stone-900"
                      aria-label="移除主图"
                      title="移除这张照片"
                    >
                      ×
                    </button>
                  </div>
                  {extra.length ? (
                    <div className="grid grid-cols-4 gap-2">
                      {extra.map((p) => (
                        <div key={p.url} className="relative">
                          <img
                            src={p.url}
                            alt="附加照片"
                            className="aspect-square w-full rounded-lg object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => removeExtra(p)}
                            className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-stone-900/80 text-xs text-white"
                            aria-label="删除这张照片"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {extra.length + 1 < MAX_PHOTOS ? (
                    <button
                      type="button"
                      onClick={() => fileInput.current?.click()}
                      className="rounded-xl border-2 border-dashed border-stone-300 py-2 text-sm font-medium text-stone-500 transition hover:border-brand-500 hover:text-brand-700 dark:border-stone-700"
                    >
                      ＋ 再添加一张（已拍 {extra.length + 1}/{MAX_PHOTOS} 张）
                    </button>
                  ) : null}
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => cameraInput.current?.click()}
                    className="grid h-32 place-items-center rounded-xl border-2 border-dashed border-stone-300 text-stone-500 transition hover:border-brand-500 hover:text-brand-700 dark:border-stone-700"
                  >
                    <span className="grid justify-items-center gap-1.5">
                      <Icon name="camera" className="size-7" />
                      <span className="text-sm font-medium">拍照</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    className="grid h-32 place-items-center rounded-xl border-2 border-dashed border-stone-300 text-stone-500 transition hover:border-brand-500 hover:text-brand-700 dark:border-stone-700"
                  >
                    <span className="grid justify-items-center gap-1.5">
                      <Icon name="image" className="size-7" />
                      <span className="text-sm font-medium">从相册选择</span>
                    </span>
                  </button>
                </div>
              )}
              <input
                className="input"
                placeholder="备注（可选）"
                value={text}
                onChange={(e) => setLog({ text: e.target.value })}
              />
              <MealTypePicker value={mealType} onChange={(v) => setLog({ mealType: v })} />
              <Button
                icon="spark"
                busy={!!busy}
                disabled={!photo}
                onClick={() =>
                  photo &&
                  void estimate(
                    settings,
                    {
                      text,
                      image: photo.model,
                      ...(extra.length ? { images: extra.map((p) => p.model) } : {}),
                    },
                    "photo",
                    day,
                  )
                }
              >
                {busy ?? "根据照片估算热量"}
              </Button>
              <Button variant="secondary" busy={!!busy} disabled={!photo} onClick={directUpload}>
                不识别，直接上传
              </Button>
            </div>
          ) : null}

          {mode === "voice" ? (
            <div className="grid justify-items-center gap-4 py-4">
              <button
                type="button"
                onClick={() => void toggleVoice()}
                disabled={!!busy || voiceRoute(settings) === null}
                className={`relative grid size-24 place-items-center rounded-full text-white shadow-lg transition disabled:opacity-50 ${
                  recorder.recording
                    ? "recording bg-rose-600"
                    : "bg-brand-700 hover:bg-brand-800 dark:bg-brand-500 dark:text-stone-950"
                }`}
                aria-label={recorder.recording ? "停止并估算" : "开始录音"}
              >
                <Icon name={recorder.recording ? "stop" : "mic"} className="relative size-9" />
              </button>
              <p
                className="text-center text-sm text-stone-500 dark:text-stone-400"
                aria-live="polite"
              >
                {busy ?? (recorder.recording ? "正在聆听… 点击停止" : "点击按钮说出你吃了什么")}
              </p>
              <p className="text-center text-xs text-stone-400">
                {voiceLabel(voiceRoute(settings))}
              </p>
              <MealTypePicker value={mealType} onChange={(v) => setLog({ mealType: v })} />
            </div>
          ) : null}
        </div>
      )}

      {error ? (
        <div className="mt-4">
          <Notice tone="error">{error}</Notice>
        </div>
      ) : null}

      {/* 有最近吃过的记录才显示这一块 */}
      {recent.length ? (
        <div className="mt-6">
          <h2 className="text-sm font-semibold">最近吃过</h2>
          <ul className="card mt-2 grid px-2 py-1">
            {recent.map((e) => (
              <li key={e.id} className="flex items-center gap-3 py-2">
                <RecentThumb photo={e.photo} />
                <button
                  type="button"
                  onClick={() => relog(e)}
                  className="min-w-0 flex-1 rounded-lg text-left"
                  title="再记一次"
                >
                  <div className="truncate text-sm font-medium">{e.title}</div>
                  <div className="truncate text-xs text-stone-500 dark:text-stone-400">
                    {relativeDay(e.date, day)} · {MEAL_TYPE_NAMES[e.mealType]} · 约
                    {Math.round(entryTotals(e).kcal)}千卡
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => relog(e)}
                  className="shrink-0 rounded-lg border border-stone-300 px-2.5 py-1 text-xs font-medium text-stone-600 transition hover:border-brand-500 hover:text-brand-700 dark:border-stone-700 dark:text-stone-300 dark:hover:text-brand-400"
                >
                  再记一次
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {askRelog ? (
        <ConfirmDialog
          title="覆盖当前内容？"
          message="上面填的内容还没保存，再记一次会把它覆盖掉。"
          confirmLabel="覆盖"
          onConfirm={() => {
            const e = askRelog;
            setAskRelog(null);
            if (e) applyRelog(e);
          }}
          onClose={() => setAskRelog(null)}
        />
      ) : null}
    </>
  );
}

/** 最近吃过列表的缩略图：仓库/数据链接直接用，老数据的本地图（Blob→临时 URL）或占位图标。 */
function RecentThumb({ photo }: { photo?: Blob | string | undefined }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!photo) return;
    if (typeof photo === "string") {
      setUrl(photo);
      return;
    }
    const u = URL.createObjectURL(photo);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [photo]);
  return url ? (
    <img src={url} alt="" className="size-11 shrink-0 rounded-lg object-cover" />
  ) : (
    <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-stone-100 text-stone-400 dark:bg-stone-800 dark:text-stone-500">
      <Icon name="image" className="size-5" />
    </span>
  );
}

/** The meal as the user left it, for the model to correct. */
export function toAnswer(draft: Draft, fallback?: MealAnswer): MealAnswer {
  return {
    title: draft.title,
    mealType: draft.mealType,
    items: draft.items,
    confidence: draft.confidence ?? fallback?.confidence ?? "medium",
    notes: draft.notes ?? "",
    heard: fallback?.heard ?? "",
  };
}

const MEAL_TYPE_NAMES: Record<MealType | "auto", string> = {
  auto: "自动识别",
  breakfast: "早餐",
  lunch: "午餐",
  dinner: "晚餐",
  snack: "加餐/零食",
};

function MealTypePicker({
  value,
  onChange,
}: {
  value: MealType | "auto";
  onChange: (v: MealType | "auto") => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="label mb-0">餐次</span>
      {(["auto", ...MEAL_TYPES] as const).map((t) => (
        <button
          key={t}
          type="button"
          className="chip"
          aria-pressed={value === t}
          onClick={() => onChange(t)}
        >
          {MEAL_TYPE_NAMES[t]}
        </button>
      ))}
    </div>
  );
}
