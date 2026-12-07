/** 运动项目清单（写死在代码里，以后要加项目改这一处）和几处共用的小零件。 */
import { dayKey } from "../data/dates";
import { Icon, type IconName } from "./kit";

export interface Sport {
  /** 存进数据库的代码；改名只改 name，代码不要动（旧记录靠它认） */
  code: string;
  name: string;
  icon: IconName;
}

/** 顺序就是打卡面板里的顺序：3 个一行 × 2 行，最后 4 个一行。 */
export const SPORTS: Sport[] = [
  { code: "run", name: "跑步", icon: "run" },
  { code: "gym", name: "健身", icon: "barbell" },
  { code: "basketball", name: "打篮球", icon: "basketball" },
  { code: "ride", name: "骑行", icon: "bike" },
  { code: "rope", name: "跳绳", icon: "jumprope" },
  { code: "badminton", name: "羽毛球", icon: "badminton" },
  { code: "swim", name: "游泳", icon: "swim" },
  { code: "walk", name: "散步", icon: "walk" },
  { code: "yoga", name: "瑜伽", icon: "yoga" },
  { code: "hike", name: "爬山", icon: "mountain" },
];

/** 项目代码 → 名称和图标。认不出的代码（清单以后改过）按「运动」显示，不至于开天窗。 */
export function sportOf(code: string): Sport {
  return SPORTS.find((s) => s.code === code) ?? { code, name: "运动", icon: "run" };
}

/** 项目图标的小底色块。 */
export function SportBadge({ code, className = "size-9" }: { code: string; className?: string }) {
  return (
    <span
      className={`${className} grid shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-200`}
    >
      <Icon name={sportOf(code).icon} className="size-5" />
    </span>
  );
}

/** 补记：归属的日子和实际按「完成打卡」那天不是同一天。 */
export function isBackfilled(c: { dateKey: string; time: number }): boolean {
  return c.dateKey !== dayKey(new Date(c.time));
}

/** 时间栏：正常打卡写几点；补记的写「补记」（打卡的钟点对那一天没有意义）。 */
export function clockLabel(c: { dateKey: string; time: number }): string {
  if (isBackfilled(c)) return "补记";
  const d = new Date(c.time);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 12月5日 周六 */
export function dateLabel(dateKey: string): string {
  const d = new Date(`${dateKey}T12:00:00`);
  return `${d.getMonth() + 1}月${d.getDate()}日 周${"日一二三四五六"[d.getDay()] ?? ""}`;
}

export const WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"];
