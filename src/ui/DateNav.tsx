/** 日期导航行：‹ 日期 › 箭头 + 回到今天 + 日历选择图标（弹出原生日历）。 */
import { useEffect, useRef, useState } from "react";
import { addDays, dayKey, parseDay, relativeDay } from "../data/dates";
import { fetchMySportDates } from "../cloud/sport";
import { Icon, Spinner } from "./kit";

/** 运动打卡日期集合的小缓存：5 分钟内反复开关日历不重复取。 */
let sportDatesCache: { at: number; dates: Set<string> } | null = null;
async function loadSportDates(): Promise<Set<string>> {
  if (sportDatesCache && Date.now() - sportDatesCache.at < 5 * 60_000) return sportDatesCache.dates;
  const dates = await fetchMySportDates();
  sportDatesCache = { at: Date.now(), dates };
  return dates;
}

/**
 * 统一的日历按钮（所有页面同一逻辑）：品牌色小按钮，点开弹出整月月历——
 * 有饮食记录的日子红点、有运动打卡的日子绿点、都有就两个点；点某天回调 onPick（各页面自己决定跳哪）。
 * 运动日期在这里统一取（5 分钟缓存），页面只需要给饮食日期。
 */
export function CalendarChip({
  month,
  dietMarks,
  sportMarks,
  loading,
  max,
  onPick,
}: {
  /** 初始展示的月份（YYYY-MM）。 */
  month: string;
  /** 有饮食记录的日期集合（红点）。 */
  dietMarks: Set<string>;
  /** 有运动打卡的日期集合（绿点）：不给 = 取自己的（内部 5 分钟缓存），看别人记录页传对方的数据。 */
  sportMarks?: Set<string> | undefined;
  /** 运动标色还在取的路上：弹窗里先转圈。 */
  loading?: boolean | undefined;
  /** 允许点的最晚日期，通常传今天。 */
  max?: string | undefined;
  /** 选完日期的跳转。 */
  onPick: (date: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [ownSport, setOwnSport] = useState<Set<string> | null>(null);
  // 自己的运动日期：第一次打开才取（5 分钟缓存）；看别人时外层直接给数据，这里不动
  useEffect(() => {
    if (!open || sportMarks || loading) return;
    loadSportDates()
      .then((dates) => setOwnSport(dates))
      .catch(() => setOwnSport(new Set()));
  }, [open, sportMarks, loading]);
  // loading = 对方的标色还在取的路上：先转圈，也别误用自己的运动日期
  const effectiveSport = sportMarks ?? (loading ? null : ownSport);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 rounded-lg bg-brand-700 px-2.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-brand-600 dark:bg-brand-500 dark:text-stone-950 dark:hover:bg-brand-400"
        aria-label="打开日历选择日期"
      >
        <Icon name="calendar" className="size-4" />
        日历
      </button>
      {open ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-stone-950/50 p-4"
          onClick={() => setOpen(false)}
        >
          <div className="card w-full max-w-xs p-4" onClick={(e) => e.stopPropagation()}>
            {effectiveSport ? (
              <MonthCalendar
                month={month}
                dietMarks={dietMarks}
                sportMarks={effectiveSport}
                max={max}
                onPick={(d) => {
                  setOpen(false);
                  onPick(d);
                }}
              />
            ) : (
              <div className="grid place-items-center py-4 text-stone-400">
                <Spinner className="size-5" />
              </div>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}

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
  dietMarks,
  sportMarks,
  loading,
  hrefFor,
}: {
  date: string;
  today: string;
  /** 有饮食记录的日期集合：给了就用统一弹窗月历（红点饮食/绿点运动），不给保持原生日历。 */
  dietMarks?: Set<string> | undefined;
  /** 有运动打卡的日期集合：看别人记录页传对方的数据；不给 = 取自己的。 */
  sportMarks?: Set<string> | undefined;
  /** 运动标色还在取的路上：弹窗里先转圈。 */
  loading?: boolean | undefined;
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
        <span className="min-w-20 text-center text-sm font-semibold">
          {relativeDay(date, today)}
        </span>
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
        {dietMarks ? (
          <CalendarChip
            month={date.slice(0, 7)}
            dietMarks={dietMarks}
            sportMarks={sportMarks}
            loading={loading}
            max={today}
            onPick={(v) => (location.hash = hrefFor(v))}
          />
        ) : (
          <CalendarButton date={date} max={today} onPick={(v) => (location.hash = hrefFor(v))} />
        )}
      </div>
    </div>
  );
}

/**
 * 月历：周一开头的整月网格。有饮食记录的日子红点、有运动打卡的日子绿点、都有就两个点；
 * 点某天跳到那一天；未来的日子置灰不可点；‹ › 自由翻月。
 */
export function MonthCalendar({
  month,
  dietMarks,
  sportMarks,
  max,
  onPick,
}: {
  /** 初始展示的月份（YYYY-MM）。 */
  month: string;
  /** 有饮食记录的日期集合（红点）。 */
  dietMarks: Set<string>;
  /** 有运动打卡的日期集合（绿点）。 */
  sportMarks: Set<string>;
  /** 允许点的最晚日期（YYYY-MM-DD），一般传今天；不给 = 都可点。 */
  max?: string | undefined;
  /** 点了某天的跳转。 */
  onPick: (date: string) => void;
}) {
  const [shown, setShown] = useState(month);
  const first = parseDay(`${shown}-01`);
  const [y, m] = [first.getFullYear(), first.getMonth()];
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // 周一开头，月初前面的空格数
  // 空格子用上个月的收尾日期做 key（不用数组下标），真格子用当月日期
  const cells: string[] = [
    ...Array.from({ length: lead }, (_, i) => dayKey(new Date(y, m, i + 1 - lead))),
    ...Array.from({ length: daysInMonth }, (_, i) => dayKey(new Date(y, m, i + 1))),
  ];
  const today = dayKey();
  const shift = (n: number) => {
    const d = new Date(y, m + n, 1);
    setShown(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  };
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          aria-label="上一月"
          onClick={() => shift(-1)}
          className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-200 dark:hover:bg-stone-800"
        >
          <Icon name="left" />
        </button>
        <div className="text-sm font-semibold">
          {y} 年 {m + 1} 月
        </div>
        <button
          type="button"
          aria-label="下一月"
          onClick={() => shift(1)}
          className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-200 dark:hover:bg-stone-800"
        >
          <Icon name="right" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-stone-400">
        {["一", "二", "三", "四", "五", "六", "日"].map((w) => (
          <div key={w}>{w}</div>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          // 月初的空位用上个月收尾的日期补齐，淡显；真正的格子从当月 1 号开始
          if (i < lead) {
            return (
              <span
                key={d}
                className="grid aspect-square place-items-center text-sm text-stone-300 dark:text-stone-700"
              >
                {Number(d.slice(-2))}
              </span>
            );
          }
          const future = max ? d > max : false;
          const hasDiet = dietMarks.has(d);
          const hasSport = sportMarks.has(d);
          return (
            <button
              key={d}
              type="button"
              disabled={future}
              aria-label={d}
              onClick={() => onPick(d)}
              className={`relative grid aspect-square place-items-center rounded-lg text-sm transition ${
                future
                  ? "cursor-not-allowed text-stone-300 dark:text-stone-700"
                  : "text-stone-700 hover:bg-stone-200 dark:text-stone-200 dark:hover:bg-stone-800"
              } ${d === today ? "ring-1 ring-brand-500" : ""}`}
            >
              {Number(d.slice(-2))}
              {hasDiet || hasSport ? (
                <span className="absolute bottom-0.5 flex gap-0.5">
                  {hasDiet ? <span className="size-1 rounded-full bg-red-500" /> : null}
                  {hasSport ? <span className="size-1 rounded-full bg-green-500" /> : null}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
