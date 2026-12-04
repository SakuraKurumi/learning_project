/** 日期导航行：‹ 日期 › 箭头 + 回到今天 + 日历选择图标（弹出原生日历）。 */
import { useRef } from "react";
import { addDays, relativeDay } from "../data/dates";
import { Icon } from "./kit";

/** 共享：品牌色日历按钮 + 隐藏 date input（点开原生日历，选完回调 onPick）。 */
export function CalendarButton({
  date,
  max,
  onPick,
  className,
}: {
  /** 日历打开时定位到的日期（YYYY-MM-DD）。 */
  date: string;
  /** 允许选择的最晚日期，通常传今天。 */
  max?: string;
  /** 选完日期的跳转。 */
  onPick: (date: string) => void;
  /** 附加/覆盖样式（例如体重打卡里需要对齐输入框的加高版）。 */
  className?: string;
}) {
  const picker = useRef<HTMLInputElement>(null);

  function openCalendar() {
    const el = picker.current;
    if (!el) return;
    try {
      el.showPicker();
    } catch {
      // 不支持 showPicker 的浏览器退回点击输入框
      el.click();
    }
  }

  return (
    <>
      {/* 非受控（key 同步外部日期）：弹窗里点日期立即触发 onInput 跳转，
          不等失焦的 change 事件；受控 value 会被重渲染冲掉弹窗刚填的值 */}
      <input
        key={date}
        ref={picker}
        type="date"
        defaultValue={date}
        max={max}
        onInput={(e) => {
          const v = e.currentTarget.value;
          if (v && v !== date) onPick(v);
        }}
        onChange={(e) => {
          const v = e.currentTarget.value;
          if (v && v !== date) onPick(v);
        }}
        className="absolute size-px opacity-0"
        tabIndex={-1}
        aria-hidden="true"
      />
      <button
        type="button"
        onClick={openCalendar}
        className={`flex items-center gap-1.5 rounded-lg bg-brand-700 px-2.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-brand-600 dark:bg-brand-500 dark:text-stone-950 dark:hover:bg-brand-400 ${className ?? ""}`}
        aria-label="打开日历选择日期"
        title="选择日期"
      >
        <Icon name="calendar" className="size-4" />
        日历
      </button>
    </>
  );
}

export function DateNav({
  date,
  today,
  hrefFor,
}: {
  date: string;
  today: string;
  /** 给定某个日期，返回跳转链接。 */
  hrefFor: (date: string) => string;
}) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-0.5">
        <a
          className="rounded-lg p-1.5 hover:bg-stone-200 dark:hover:bg-stone-800"
          href={hrefFor(addDays(date, -1))}
          aria-label="前一天"
        >
          <Icon name="left" />
        </a>
        <span className="min-w-20 text-center text-sm font-semibold">{relativeDay(date, today)}</span>
        <a
          className={`rounded-lg p-1.5 hover:bg-stone-200 dark:hover:bg-stone-800 ${date >= today ? "pointer-events-none opacity-30" : ""}`}
          href={hrefFor(addDays(date, 1))}
          aria-label="后一天"
          aria-disabled={date >= today}
        >
          <Icon name="right" />
        </a>
      </div>
      <div className="flex items-center gap-2">
        {date !== today ? (
          <a
            className="rounded-lg border border-stone-300 bg-white px-2.5 py-[5px] text-xs font-medium text-stone-800 transition hover:bg-stone-100 dark:border-white/15 dark:bg-white/5 dark:text-stone-100 dark:hover:bg-white/10"
            href={hrefFor(today)}
          >
            回到今天
          </a>
        ) : null}
        <CalendarButton date={date} max={today} onPick={(v) => (location.hash = hrefFor(v))} />
      </div>
    </div>
  );
}
