/**
 * 页面内的确认框：删除这类不能恢复的操作用。
 * 不用系统自带的确认框：侧边栏浏览器和部分内嵌浏览器里它弹不出来，页面还会卡住，看起来像「点了没反应」。
 * 占一层浏览器历史，系统返回先关确认框，不会直接跳出本页。
 */
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "./kit";

const DANGER_BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-rose-500 dark:text-stone-950 dark:hover:bg-rose-400";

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
  confirmLabel = "删除",
  onConfirm,
  onClose,
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  /** 点了确认后要做的事（这时确认框已经收起） */
  onConfirm: () => void;
  /** 关掉确认框：点「取消」、点外面的遮罩、按 Esc、系统返回 */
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

  useEffect(() => {
    try {
      history.pushState({ confirm: true }, "");
      layers.current += 1;
    } catch {
      // 个别环境禁止加历史层：确认框照常用，只是系统返回会直接离开本页
    }
    panel.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finishRef.current(closeRef.current);
    };
    const onPop = () => {
      // 系统返回：历史层已经被退掉了，这里只收界面
      if (!history.state?.confirm) closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", onPop);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  /** 收起：先把确认框占的历史层退掉（不然下次返回会多退一步） */
  function finish(then: () => void) {
    if (done.current) return;
    done.current = true;
    if (layers.current > 0 && history.state?.confirm) history.go(-layers.current);
    then();
  }
  /** 经 ref 调用：按 Esc 时用的总是最新的收起函数 */
  const finishRef = useRef<(then: () => void) => void>(() => {});
  finishRef.current = finish;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center p-6"
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
    >
      <button
        type="button"
        aria-label="关闭"
        className="backdrop-in absolute inset-0 cursor-default bg-stone-950/50"
        onClick={() => finish(onClose)}
      />
      <div
        ref={panel}
        tabIndex={-1}
        className="sheet-in relative w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl outline-none dark:bg-stone-900"
      >
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="mt-2 text-sm break-words text-stone-600 dark:text-stone-300">{message}</p>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <Button variant="secondary" onClick={() => finish(onClose)}>
            取消
          </Button>
          <button type="button" className={DANGER_BUTTON} onClick={() => finish(onConfirm)}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
