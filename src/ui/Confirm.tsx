/**
 * 页面内的确认面板：删除这类不能恢复的操作用。
 * 不用系统自带的确认框：侧边栏浏览器和部分内嵌浏览器里它弹不出来，页面还会卡住，看起来像「点了没反应」。
 * 手机上从底部滑出来，盖住底部导航；宽屏上是居中的小窗。
 * 占一层浏览器历史，系统返回先关面板，不会直接跳出本页。
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/** 面板里的两个按钮：上下各占一块，高度不小于 48px（手机上好点）。 */
const ROW =
  "flex min-h-12 w-full items-center justify-center rounded-xl bg-stone-100 px-4 text-[15px] font-medium transition hover:bg-stone-200 active:bg-stone-200 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-stone-100 disabled:active:bg-stone-100 dark:bg-stone-800 dark:hover:bg-stone-700 dark:active:bg-stone-700 dark:disabled:hover:bg-stone-800 dark:disabled:active:bg-stone-800";
/** 确认：柔和的红字，不用大面积的实色红底。 */
const CONFIRM_ROW = `${ROW} text-rose-600 focus-visible:outline-rose-500 dark:text-rose-400`;
/** 取消：灰白的字。 */
const CANCEL_ROW = `${ROW} text-stone-600 focus-visible:outline-stone-400 dark:text-stone-200`;

/** 失败原因换成人话：断网和别的错误分开说。 */
function reasonOf(err: unknown, fallback: string): string {
  if (err instanceof TypeError) return "网络连接不上，请检查网络后再试。";
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/**
 * 点了确认框的「确认」之后如果要马上跳转（返回上一页、换成别的页面），用这个。
 * 确认框占的那层历史是异步退掉的：不等它退掉就跳，会跳错（比如一次退两页，或者把要去的页面替换掉的是那一层）。
 */
export function afterConfirm(then: () => void): void {
  if (!history.state?.confirm) {
    then();
    return;
  }
  let timer: number | undefined;
  const onPop = () => {
    window.clearTimeout(timer);
    then();
  };
  // 万一那层一直没退（个别环境），也不能卡住不跳
  timer = window.setTimeout(() => {
    window.removeEventListener("popstate", onPop);
    then();
  }, 600);
  window.addEventListener("popstate", onPop, { once: true });
}

export function ConfirmDialog({
  title,
  message,
  subject,
  confirmLabel = "删除记录",
  busyLabel = "删除中…",
  failureText = "没有成功，请再试一次。",
  onConfirm,
  onDone,
  onClose,
}: {
  title: string;
  /** 标题下面的一句灰色小字（提醒的话）。 */
  message: ReactNode;
  /** 要操作的那一条叫什么（菜名、运动名）：单独一行，太长时省略。 */
  subject?: string;
  confirmLabel?: string;
  /** 正在提交时，确认按钮上的字。 */
  busyLabel?: string;
  /** 提交失败、又拿不到具体原因时显示的字。 */
  failureText?: string;
  /**
   * 点了确认要做的事。返回 Promise 时面板会等它：成功后面板自己收起；失败则留在原地，
   * 显示原因，可以再点一次（提交期间按钮不能点，不会重复提交）。不返回 Promise 时点完就收起。
   */
  onConfirm: () => unknown;
  /** 提交成功、面板开始收起之后要做的事（比如返回上一页）。要跳转的话直接写在这里，面板会等它占的历史层退完。 */
  onDone?: () => void;
  /** 关掉面板：点「取消」、点外面的遮罩、按 Esc、系统返回。 */
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  /** 经 ref 调用：关闭函数每次渲染都是新的，效果里用最新的那一个 */
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  /** 自己在浏览器历史里加了几层（开发模式会多加一层），收起时一起退掉 */
  const layers = useRef(0);
  /** 防止连点两次 */
  const done = useRef(false);
  /** 正在提交：按钮和遮罩都不响应，系统返回也不收起（等它结束） */
  const submitting = useRef(false);
  /** 面板已经不在页面上了：提交结束后什么都不做 */
  const alive = useRef(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const messageId = useId();

  useEffect(() => {
    alive.current = true;
    try {
      history.pushState({ confirm: true }, "");
      layers.current += 1;
    } catch {
      // 个别环境禁止加历史层：面板照常用，只是系统返回会直接离开本页
    }
    panel.current?.focus();
    // 面板后面的页面不许滚动
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finishRef.current(closeRef.current);
    };
    const onPop = () => {
      if (history.state?.confirm) return;
      // 系统返回：历史层已经被退掉了，这里只收面板
      layers.current = 0;
      if (submitting.current) return;
      finishRef.current(closeRef.current);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", onPop);
    return () => {
      alive.current = false;
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  /** 收起：先把面板占的历史层退掉（不然下次返回会多退一步） */
  function finish(then: () => void) {
    if (done.current) return;
    done.current = true;
    if (layers.current > 0 && history.state?.confirm) history.go(-layers.current);
    then();
  }
  /** 经 ref 调用：按 Esc 和系统返回用的总是最新的收起函数；提交中不理会 */
  const finishRef = useRef<(then: () => void) => void>(() => {});
  finishRef.current = (then: () => void) => {
    if (submitting.current) return;
    finish(then);
  };

  /** 失败：面板不收，写上原因，按钮恢复可以再点。 */
  function fail(err: unknown) {
    submitting.current = false;
    if (!alive.current) return;
    setBusy(false);
    setError(reasonOf(err, failureText));
  }

  /** 提交成功：收起面板，再接着做要做的（这时面板占的历史层正在退，跳转交给 afterConfirm）。 */
  function succeed() {
    if (!alive.current) return;
    finish(() => {
      closeRef.current();
      if (onDone) afterConfirm(onDone);
    });
  }

  async function submit() {
    if (done.current || submitting.current) return;
    setError(null);
    let pending: Promise<unknown>;
    try {
      const result: unknown = onConfirm();
      // 不等结果的：点完就收起
      if (!(result instanceof Promise)) {
        finish(closeRef.current);
        return;
      }
      pending = result;
    } catch (err) {
      fail(err);
      return;
    }
    submitting.current = true;
    setBusy(true);
    try {
      await pending;
    } catch (err) {
      fail(err);
      return;
    }
    submitting.current = false;
    succeed();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={messageId}
    >
      <button
        type="button"
        aria-label="关闭"
        disabled={busy}
        className="backdrop-in absolute inset-0 cursor-default bg-stone-950/50 touch-none"
        onClick={() => finishRef.current(closeRef.current)}
      />
      <div
        ref={panel}
        tabIndex={-1}
        className="sheet-in relative flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2.5rem)] flex-col overflow-y-auto rounded-t-[20px] border border-stone-200/80 bg-white pb-[env(safe-area-inset-bottom)] shadow-xl outline-none sm:w-full sm:max-w-[360px] sm:rounded-[20px] sm:pb-0 dark:border-stone-800 dark:bg-stone-900"
      >
        {/* 手机上：顶部一条低调的拖动指示条 */}
        <div
          aria-hidden="true"
          className="mx-auto mt-2 mb-1 h-1 w-10 shrink-0 rounded-full bg-stone-200 sm:hidden dark:bg-stone-700"
        />
        <div className="px-5 pt-3 pb-4 sm:pt-5 sm:pb-5">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          <p id={messageId} className="mt-1.5 text-sm text-stone-500 dark:text-stone-400">
            {message}
          </p>
          {subject ? (
            <p
              className="mt-3 truncate text-[15px] font-medium text-stone-700 dark:text-stone-200"
              title={subject}
            >
              {subject}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="mt-3 text-sm break-words text-rose-600 dark:text-rose-400">
              {error}
            </p>
          ) : null}
          <div className="mt-5 grid gap-2">
            <button
              type="button"
              className={CONFIRM_ROW}
              disabled={busy}
              onClick={() => void submit()}
            >
              {busy ? busyLabel : confirmLabel}
            </button>
            <button
              type="button"
              className={CANCEL_ROW}
              disabled={busy}
              onClick={() => finishRef.current(closeRef.current)}
            >
              取消
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
