/** The week: calories per day against the goal, averages, streak. */
import { useMemo, useState } from "react";
import { addDays, dayKey, formatDay, parseDay, weekStart } from "../data/dates";
import { streak, weekSummary } from "../data/stats";
import { Button, Icon, type IconName, MacroLine, PageTitle } from "./kit";
import { MonthCalendar } from "./DateNav";
import { go, href } from "./router";
import { useApp } from "./state";

/** 统计卡主题色：text 用于图标/数字，bar 用于进度条已完成段。 */
const ACCENTS = {
  orange: { text: "text-orange-500", bar: "bg-orange-500" },
  green: { text: "text-green-500", bar: "bg-green-500" },
  blue: { text: "text-blue-500", bar: "bg-blue-500" },
  purple: { text: "text-purple-500", bar: "bg-purple-500" },
} as const;

type AccentKey = keyof typeof ACCENTS;

function StatCard({
  icon,
  label,
  accent,
  value,
  unit,
  note,
  tag,
  progress,
}: {
  icon: IconName;
  label: string;
  accent: AccentKey;
  value: string;
  unit?: string;
  note?: string;
  tag?: string;
  /** 0~1，有值则画 4px 进度条。 */
  progress?: number;
}) {
  const a = ACCENTS[accent];
  return (
    <div className="rounded-[14px] border border-stone-200/80 bg-white p-4 transition-colors duration-150 hover:border-stone-300 dark:border-white/10 dark:bg-[#1e1e22] dark:hover:border-white/20">
      <div className={`flex items-center gap-1.5 text-xs font-medium ${a.text}`}>
        <Icon name={icon} className="size-4" />
        {label}
      </div>
      <div className="mt-2.5 flex items-baseline gap-1">
        <span className={`num text-[28px] leading-none font-bold tracking-tight ${a.text}`}>
          {value}
        </span>
        {unit ? <span className="text-xs text-stone-500 dark:text-stone-400">{unit}</span> : null}
      </div>
      {tag ? (
        <span className="mt-2.5 inline-block rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-500 dark:bg-white/10 dark:text-stone-400">
          {tag}
        </span>
      ) : note ? (
        <div className="mt-2.5 text-xs text-stone-500 dark:text-stone-400">{note}</div>
      ) : null}
      {progress !== undefined ? (
        <div
          className="mt-3 h-1 overflow-hidden rounded-full bg-stone-200/70 dark:bg-white/10"
          role="progressbar"
          aria-valuenow={Math.round(progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`h-full rounded-full transition-[width] duration-700 ${a.bar}`}
            style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

export function Week({ date }: { date?: string | undefined }) {
  const { entries, goals } = useApp();
  const today = dayKey();
  const start = weekStart(date ?? today);
  const week = useMemo(() => weekSummary(entries, start, goals), [entries, start, goals]);
  // 日历上标色的日子：有饮食记录的每一天
  const marks = useMemo(() => new Set(entries.map((e) => e.date)), [entries]);
  const thisWeek = start === weekStart(today);
  const end = addDays(start, 6);
  // 数字短格式（10.26 – 11.1）：两位数日期也不会把头部挤换行
  const fmtShort = (d: string) => {
    const dt = parseDay(d);
    return `${dt.getMonth() + 1}.${dt.getDate()}`;
  };
  const range = `${fmtShort(start)} – ${fmtShort(end)}`;

  const max = Math.max(goals.kcal * 1.3, ...week.days.map((d) => d.kcal));
  const tickTop = Math.max(100, Math.round(max / 100) * 100);
  const pct = (kcal: number) => (kcal / max) * 100;
  const diff = Math.round(week.average.kcal - goals.kcal);
  const streakDays = streak(entries, today);
  /** 顶部「日历」按钮弹出的整月月历 */
  const [calOpen, setCalOpen] = useState(false);

  return (
    <>
      <PageTitle title={thisWeek ? "本周" : "周统计"} subtitle={range}>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setCalOpen(true)}
            className="flex items-center gap-1.5 rounded-lg bg-brand-700 px-2.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-brand-600 dark:bg-brand-500 dark:text-stone-950 dark:hover:bg-brand-400"
            aria-label="打开日历选择日期"
          >
            <Icon name="calendar" className="size-4" />
            日历
          </button>
          <a
            className="rounded-lg p-2 hover:bg-stone-200 dark:hover:bg-stone-800"
            href={href({ name: "week", date: addDays(start, -7) })}
            aria-label="上一周"
          >
            <Icon name="left" />
          </a>
          {!thisWeek ? (
            <a
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-[5px] text-xs font-medium text-stone-800 transition hover:bg-stone-100 dark:border-white/15 dark:bg-white/5 dark:text-stone-100 dark:hover:bg-white/10"
              href={href({ name: "week" })}
            >
              回到本周
            </a>
          ) : null}
          <a
            className={`rounded-lg p-2 hover:bg-stone-200 dark:hover:bg-stone-800 ${thisWeek ? "pointer-events-none opacity-30" : ""}`}
            href={href({ name: "week", date: addDays(start, 7) })}
            aria-label="下一周"
            aria-disabled={thisWeek}
          >
            <Icon name="right" />
          </a>
        </div>
      </PageTitle>

      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <StatCard
          icon="flame"
          label="日均摄入"
          accent="orange"
          value={week.logged ? `${Math.round(week.average.kcal)}` : "–"}
          unit="千卡"
          note={week.logged ? `较目标 ${diff > 0 ? "+" : ""}${diff} 千卡` : "本周还没有记录"}
        />
        <StatCard
          icon="target"
          label="达标天数"
          accent="green"
          value={`${week.onTarget}/${week.logged}`}
          tag="误差 ±10% 以内"
          progress={week.logged ? week.onTarget / week.logged : 0}
        />
        <StatCard
          icon="calendar"
          label="已记录"
          accent="blue"
          value={`${week.logged}/7`}
          unit="天"
          progress={week.logged / 7}
        />
        <StatCard icon="medal" label="连续打卡" accent="purple" value={`${streakDays}`} unit="天" />
      </div>

      <section className="card mt-4" aria-label="每日热量">
        <div className="relative mt-5 h-48">
          {/* 纵轴刻度：叠放在图区左缘、对齐三条网格线，图区占满整卡宽度，左右留白对称 */}
          <div className="pointer-events-none absolute inset-y-0 left-0 z-10 flex flex-col justify-between text-[10px] text-stone-400">
            <span className="num -translate-y-1/2">{tickTop}</span>
            <span className="num -translate-y-1/2">{Math.round(tickTop / 2)}</span>
            <span className="num -translate-y-1/2">0</span>
          </div>
          <div className="relative h-full">
            <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-stone-100 dark:border-stone-800" />
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-stone-100 dark:border-stone-800" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 border-t border-stone-200 dark:border-stone-700" />
            {/* 目标线：无背景，数字红色重点 */}
            <div className="absolute inset-x-0 z-10" style={{ bottom: `${pct(goals.kcal)}%` }}>
              <div className="absolute right-0 bottom-1.5 flex items-end gap-1">
                <span className="text-[10px] leading-tight text-stone-500 dark:text-stone-400">
                  目标
                </span>
                <span className="num text-lg leading-none font-bold text-rose-500">
                  {goals.kcal}
                </span>
                <span className="text-[10px] leading-tight text-stone-500 dark:text-stone-400">
                  千卡
                </span>
              </div>
              <div className="border-t-2 border-dashed border-brand-500 dark:border-brand-400" />
            </div>
            <div className="grid h-full grid-cols-7 gap-2 sm:gap-4">
              {week.days.map((d) => {
                const over = d.kcal > goals.kcal * 1.1;
                const color = over
                  ? "bg-rose-400 dark:bg-rose-500"
                  : d.onTarget
                    ? "bg-brand-600 dark:bg-brand-400"
                    : "bg-brand-200 dark:bg-brand-800";
                return d.date > today ? (
                  <div
                    key={d.date}
                    className="flex h-full flex-col items-center justify-end"
                    aria-hidden="true"
                  >
                    <span className="h-1 w-full max-w-12 rounded-full bg-stone-200/60 dark:bg-stone-800/60" />
                  </div>
                ) : (
                  <a
                    key={d.date}
                    href={href({ name: "day", date: d.date })}
                    title={`${formatDay(d.date)}: ${Math.round(d.kcal)} kcal`}
                    className="flex h-full flex-col items-center justify-end"
                  >
                    {d.meals > 0 ? (
                      <>
                        <span className="num mb-1 text-[11px] text-stone-500 dark:text-stone-400">
                          {Math.round(d.kcal)}
                        </span>
                        <span
                          className={`w-full max-w-12 rounded-t-lg rounded-b-sm transition-[height] duration-700 ${color}`}
                          style={{ height: `${pct(d.kcal)}%` }}
                        />
                      </>
                    ) : (
                      <span className="h-1 w-full max-w-12 rounded-full bg-stone-200 dark:bg-stone-800" />
                    )}
                  </a>
                );
              })}
            </div>
          </div>
        </div>
        <div className="mt-2 grid grid-cols-7 gap-2 text-center text-xs sm:gap-4">
          {week.days.map((d) => (
            <span
              key={d.date}
              className={
                d.date === today
                  ? "font-bold text-brand-700 dark:text-brand-400"
                  : "text-stone-500 dark:text-stone-400"
              }
            >
              {formatDay(d.date, "short")}
            </span>
          ))}
        </div>
      </section>

      <section className="card mt-4 py-1">
        <ul className="divide-y divide-stone-100 dark:divide-stone-800">
          {week.days.map((d) =>
            d.date > today ? (
              <li key={d.date} className="flex items-center justify-between gap-3 py-3 opacity-50">
                <div>
                  <div className="font-medium">{formatDay(d.date)}</div>
                  <span className="text-xs text-stone-400">未到这天</span>
                </div>
                <span className="text-xs text-stone-400">—</span>
              </li>
            ) : (
              <li key={d.date}>
                <a
                  href={href({ name: "day", date: d.date })}
                  className="flex items-center justify-between gap-3 py-3 hover:opacity-80"
                >
                  <div>
                    <div className="font-medium">{formatDay(d.date)}</div>
                    {d.meals > 0 ? (
                      <MacroLine n={d} />
                    ) : (
                      <span className="text-xs text-stone-400">暂无记录</span>
                    )}
                  </div>
                  <div className="num text-right">
                    <span className="font-semibold">{Math.round(d.kcal)}</span>
                    <span className="text-xs text-stone-500"> / {goals.kcal}</span>
                  </div>
                </a>
              </li>
            ),
          )}
        </ul>
      </section>

      <div className="mt-5 flex justify-center">
        <Button
          variant="secondary"
          icon="spark"
          disabled={week.logged === 0}
          onClick={() =>
            go({
              name: "coach",
              ask: "帮我复盘一下这周的饮食：哪些做得不错，最近吃多了还是吃少了，下周应该怎么调整？",
            })
          }
        >
          让 AI 教练分析本周饮食
        </Button>
      </div>

      {/* 顶部「日历」按钮弹出的整月月历：有记录的日子标色，点某天跳到那天的记录 */}
      {calOpen ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-stone-950/50 p-4"
          onClick={() => setCalOpen(false)}
        >
          <div className="card w-full max-w-xs p-4" onClick={(e) => e.stopPropagation()}>
            <MonthCalendar
              month={start.slice(0, 7)}
              marks={marks}
              max={today}
              onPick={(d) => {
                setCalOpen(false);
                location.hash = href({ name: "day", date: d });
              }}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
