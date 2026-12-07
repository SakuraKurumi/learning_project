/** Chat with a coach that sees your goals and your week. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AiError, canSearch } from "../ai/call";
import { coachReply } from "../ai/coach";
import { dayKey, weekStart } from "../data/dates";
import * as db from "../data/db";
import { type AnswerEnd, type ChatMessage, newId } from "../data/model";
import { streak, weekSummary } from "../data/stats";
import { Button, Icon, Notice, PageTitle, Spinner } from "./kit";
import { go } from "./router";
import { useApp } from "./state";

const STARTERS = [
  "晚饭吃什么能补足今天的蛋白质目标？",
  "我这周吃得怎么样？吃多了还是吃少了？",
  "推荐 3 个 200 千卡以内的高蛋白零食。",
  "为什么我周末总是容易吃超标？",
];

/** Shown under an answer that did not end on its own. */
const END_NOTES: Record<AnswerEnd, string> = {
  stopped: "已停止生成。",
  length: "达到模型长度限制而被截断，你可以让它继续。",
  truncated: "连接提前断开，回答不完整。",
  refusal: "模型拒绝继续回答。",
  "content-filter": "触发了服务商的内容过滤。",
};

/** The composer grows with its text up to this height, then scrolls. */
const COMPOSER_MAX = 160;

/**
 * Module-level background runner so leaving the Coach view does not abort
 * an in-flight answer; the reply finishes and is saved to IndexedDB.
 */
interface CoachRunState {
  streaming: string | null;
  searching: boolean;
  error: { message: string; retry: boolean } | null;
}

const coachRun = {
  state: { streaming: null, searching: false, error: null } as CoachRunState,
  abort: null as AbortController | null,
  listeners: new Set<() => void>(),
  notify() {
    for (const l of this.listeners) l();
  },
  set(patch: Partial<CoachRunState>) {
    this.state = { ...this.state, ...patch };
    this.notify();
  },
  stop() {
    this.abort?.abort();
  },
  async start(
    settings: NonNullable<ReturnType<typeof useApp>["settings"]>,
    context: Parameters<typeof coachReply>[1],
    history: ChatMessage[],
    onDone: (reply: ChatMessage) => void,
  ) {
    this.abort = new AbortController();
    this.set({ error: null, streaming: "", searching: false });
    try {
      const a = await coachReply({ settings, signal: this.abort.signal }, context, history, {
        onText: (t) => this.set({ searching: false, streaming: t }),
        onSearch: () => this.set({ searching: true }),
      });
      const reply: ChatMessage = {
        id: newId(),
        role: "assistant",
        text: a.text,
        time: Date.now(),
        ...(a.end ? { end: a.end } : {}),
        ...(a.sources ? { sources: a.sources } : {}),
      };
      await db.putChat(reply).catch(() => {});
      onDone(reply);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        this.set({
          error: {
            message: err instanceof Error ? err.message : String(err),
            retry: !(err instanceof AiError) || err.retryable,
          },
        });
      }
    } finally {
      this.abort = null;
      this.set({ streaming: null, searching: false });
    }
  },
};

export function Coach({ ask }: { ask?: string | undefined }) {
  const { entries, profile, goals, settings, revision } = useApp();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [runState, setRunState] = useState<CoachRunState>(coachRun.state);
  const { streaming, searching, error } = runState;
  const [loaded, setLoaded] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  /** The question asked last on this screen: its exchange starts at the top. */
  const [turn, setTurn] = useState<string | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const reveal = useRef<string | null>(null);
  const asked = useRef(false);
  const today = dayKey();

  useEffect(() => {
    const sync = () => setRunState(coachRun.state);
    coachRun.listeners.add(sync);
    sync();
    return () => {
      coachRun.listeners.delete(sync);
    };
  }, []);

  const context = useMemo(() => {
    const start = weekStart(today);
    const week = weekSummary(entries, start, goals);
    const inWeek = entries.filter((e) => e.date >= start);
    return { profile, goals, week, today, entries: inWeek, streak: streak(entries, today) };
  }, [entries, profile, goals, today]);

  // Read again after a sync brings messages from another device, or when a background reply finishes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-read on each sync or completion
  useEffect(() => {
    void db
      .chatHistory()
      .then(setMessages)
      .finally(() => setLoaded(true));
  }, [revision, streaming === null]);

  // Open on the latest exchange. The whole page scrolls, so its very bottom
  // keeps the last answer clear of the composer and the tab bar.
  useEffect(() => {
    if (loaded) window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [loaded]);

  // A new question goes to the top of the screen: its answer is read from the start.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once the question is rendered
  useEffect(() => {
    if (!reveal.current) return;
    document.getElementById(`m-${reveal.current}`)?.scrollIntoView({ block: "start" });
    reveal.current = null;
  }, [messages]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: measure on each change of the text
  useLayoutEffect(() => {
    const el = composer.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX)}px`;
  }, [input]);

  /** Answers the last question of `history`. */
  async function answer(history: ChatMessage[]) {
    if (!settings) return;
    await coachRun.start(settings, context, history, (reply) => {
      setMessages((m) => (m.some((x) => x.id === reply.id) ? m : [...m, reply]));
    });
  }

  async function send(text: string) {
    if (!settings || !text.trim() || streaming !== null) return;
    const question: ChatMessage = {
      id: newId(),
      role: "user",
      text: text.trim(),
      time: Date.now(),
    };
    const history = [...messages, question];
    reveal.current = question.id;
    setTurn(question.id);
    setMessages(history);
    setInput("");
    setConfirmClear(false);
    await db.putChat(question).catch(() => {});
    await answer(history);
  }

  // A question handed over by another view (the week's "Ask the coach").
  useEffect(() => {
    if (ask && settings && loaded && !asked.current) {
      asked.current = true;
      // 交给教练后把 ?ask= 从地址里去掉（刷新不会重问）；走路由替换，页面历史才对得上
      go({ name: "coach" }, { replace: true });
      void send(ask);
    }
  });

  if (!settings) {
    return (
      <>
        <PageTitle title="AI 教练" />
        <div className="card grid gap-3">
          <p>AI 教练需要连接大模型，请先在设置中配置。</p>
          <div>
            <Button icon="gear" onClick={() => go({ name: "settings" })}>
              前往设置
            </Button>
          </div>
        </div>
      </>
    );
  }

  const busy = streaming !== null;
  const searches = canSearch(settings);
  const unanswered = messages.at(-1)?.role === "user";
  // On a touch keyboard Enter makes a new line; the send button sends.
  const enterSends = !window.matchMedia("(pointer: coarse)").matches;
  const split = turn ? messages.findIndex((m) => m.id === turn) : -1;
  const earlier = split < 0 ? messages : messages.slice(0, split);
  const current = split < 0 ? [] : messages.slice(split);

  const tail = (
    <>
      {busy && streaming ? (
        <Bubble message={{ id: "live", role: "assistant", text: streaming, time: 0 }} live />
      ) : null}
      {busy && (searching || !streaming) ? (
        <div className="flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400">
          <Spinner /> {searching ? "正在联网搜索…" : "思考中…"}
        </div>
      ) : null}
      {error ? (
        <Notice tone="error">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span>{error.message}</span>
            {error.retry && unanswered && !busy ? (
              <button
                type="button"
                className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
                onClick={() => void answer(messages)}
              >
                <Icon name="retry" className="size-4" />
                重试
              </button>
            ) : null}
          </div>
        </Notice>
      ) : null}
    </>
  );

  return (
    <div className="flex min-h-[calc(100dvh-11rem)] flex-col">
      <PageTitle
        title="AI 教练"
        subtitle={
          searches
            ? "了解你的目标和本周饮食记录，并支持联网搜索。"
            : "了解你的目标和本周饮食记录。"
        }
      >
        {messages.length === 0 ? null : confirmClear ? (
          <div className="flex items-center gap-1">
            <span className="mr-1 text-sm text-stone-600 dark:text-stone-300">
              确定清空对话吗？
            </span>
            <Button
              variant="danger"
              onClick={() =>
                void db.clearChat().then(() => {
                  setMessages([]);
                  setTurn(null);
                  coachRun.set({ error: null });
                  setConfirmClear(false);
                })
              }
            >
              清空
            </Button>
            <Button variant="ghost" onClick={() => setConfirmClear(false)}>
              取消
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            icon="trash"
            disabled={busy}
            onClick={() => setConfirmClear(true)}
          >
            清空
          </Button>
        )}
      </PageTitle>

      <div className="flex-1 space-y-3" role="log" aria-label="对话记录" aria-busy={busy}>
        {messages.length === 0 && !busy ? (
          <div className="grid gap-2">
            <p className="text-sm text-stone-500 dark:text-stone-400">试试这样问：</p>
            <div className="flex flex-wrap gap-2">
              {STARTERS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="chip text-left"
                  onClick={() => void send(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {earlier.map((m) => (
          <Bubble key={m.id} message={m} />
        ))}
        {split < 0 ? (
          tail
        ) : (
          // The exchange under way takes a screen, so its question can sit at the top.
          <div className="min-h-[calc(100dvh-15rem)] space-y-3 sm:min-h-[calc(100dvh-11rem)]">
            {current.map((m) => (
              <Bubble key={m.id} message={m} />
            ))}
            {tail}
          </div>
        )}
      </div>

      <form
        className="sticky bottom-20 mt-4 flex items-end gap-2 rounded-2xl border border-stone-200 bg-white/90 p-2 shadow-lg backdrop-blur focus-within:border-brand-500 sm:bottom-4 dark:border-stone-800 dark:bg-stone-900/90"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <textarea
          ref={composer}
          rows={1}
          className="max-h-40 min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-base outline-none placeholder:text-stone-400 sm:text-sm dark:placeholder:text-stone-500"
          placeholder="问问饮食搭配、热量分析或减脂建议…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (enterSends && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input);
            }
          }}
          enterKeyHint={enterSends ? "send" : "enter"}
          aria-label="消息"
        />
        {busy ? (
          <Button variant="secondary" icon="stop" onClick={() => coachRun.stop()}>
            停止
          </Button>
        ) : (
          <Button type="submit" disabled={!input.trim()} aria-label="发送">
            <Icon name="send" className="size-4" />
          </Button>
        )}
      </form>
    </div>
  );
}

/** Links leave the app; a wide table scrolls inside the bubble. */
const MARKDOWN: Components = {
  a: ({ node: _, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
  table: ({ node: _, ...props }) => (
    <div className="overflow-x-auto">
      <table {...props} />
    </div>
  ),
};

function Bubble({ message, live = false }: { message: ChatMessage; live?: boolean }) {
  const mine = message.role === "user";
  return (
    <div
      id={`m-${message.id}`}
      className={`flex scroll-mt-20 flex-col gap-1 ${mine ? "items-end" : "items-start"}`}
    >
      <div
        className={`max-w-[85%] min-w-0 rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
          mine
            ? "rounded-br-md bg-brand-700 whitespace-pre-wrap text-white dark:bg-brand-600"
            : "markdown rounded-bl-md border border-stone-200 bg-white dark:border-stone-800 dark:bg-stone-900"
        }`}
      >
        {mine ? (
          message.text
        ) : (
          // The coach answers in Markdown: no raw HTML, and no images, which the CSP blocks.
          <Markdown remarkPlugins={[remarkGfm]} components={MARKDOWN} disallowedElements={["img"]}>
            {message.text}
          </Markdown>
        )}
      </div>
      {!mine && !live && message.sources?.length ? <Sources sources={message.sources} /> : null}
      {mine || live ? null : (
        <div className="flex flex-wrap items-center gap-x-3 px-1 text-xs text-stone-500 dark:text-stone-400">
          <CopyButton text={message.text} />
          {message.end ? (
            <span className={message.end === "stopped" ? "" : "text-amber-700 dark:text-amber-400"}>
              {END_NOTES[message.end]}
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The pages a web search brought, under the answer that used them. */
function Sources({ sources }: { sources: NonNullable<ChatMessage["sources"]> }) {
  return (
    <details className="max-w-[85%] px-1 text-xs text-stone-500 dark:text-stone-400">
      <summary className="cursor-pointer select-none hover:text-stone-900 dark:hover:text-white">
        参考了 {sources.length} 个网页来源
      </summary>
      <ol className="mt-1 grid list-decimal gap-0.5 pl-5">
        {sources.map((s) => (
          <li key={s.url} className="min-w-0 truncate">
            <a
              href={s.url}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2 hover:text-stone-900 dark:hover:text-white"
            >
              {s.title || hostOf(s.url)}
            </a>
            {s.title ? <span className="ml-1 opacity-70">{hostOf(s.url)}</span> : null}
          </li>
        ))}
      </ol>
    </details>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      className="-mx-1 inline-flex items-center gap-1 rounded-md px-1 py-0.5 transition hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:text-white"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => setCopied(true),
          () => undefined,
        )
      }
    >
      <Icon name={copied ? "check" : "copy"} className="size-3.5" />
      {copied ? "已复制" : "复制"}
    </button>
  );
}
