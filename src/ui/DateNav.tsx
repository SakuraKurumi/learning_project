/** 日期导航行：‹ 日期 › 箭头 + 回到今天 + 日历选择图标（弹出原生日历）。 */
import { useRef } from "react";
import { addDays, relativeDay } from "../data/dates";
import { Icon } from "./kit";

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
          <a className="chip" href={hrefFor(today)}>
            回到今天
          </a>
        ) : null}
        <input
          ref={picker}
          type="date"
          value={date}
          max={today}
          onChange={(e) => {
            const v = e.target.value;
            if (v) location.hash = hrefFor(v);
          }}
          className="absolute size-px opacity-0"
          tabIndex={-1}
          aria-hidden="true"
        />
        <button
          type="button"
          onClick={openCalendar}
          className="flex items-center gap-1.5 rounded-lg bg-brand-700 px-2.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-brand-600 dark:bg-brand-500 dark:text-stone-950 dark:hover:bg-brand-400"
          aria-label="打开日历选择日期"
          title="选择日期"
        >
          <Icon name="calendar" className="size-4" />
          日历
        </button>
      </div>
    </div>
  );
}
