/** 群友动态：公开用户的饮食记录和运动打卡按时间混排（默认最近 30 天，新→旧；可按人/按日期/按类型筛选）。 */
import { type ReactNode, useEffect, useMemo, useReducer, useRef, useState } from "react";
import * as tcb from "../cloud/tcb";
import {
  type SportCheckin,
  type SportFeedItem,
  type SportLeaderRow,
  fetchSportFeed,
  fetchSportLeaderboard,
} from "../cloud/sport";
import { dayKey } from "../data/dates";
import { Button, Icon, type IconName, PageTitle, Spinner } from "./kit";
import { CalendarChip } from "./DateNav";
import { isOwner, OwnerBadge } from "./OwnerBadge";
import { go } from "./router";
import { SPORT_CHECKIN_ADDED, SPORT_CHECKIN_REMOVED, SPORT_CHECKIN_UPDATED } from "./SportSheet";
import { sportOf } from "./sports";
import { useApp } from "./state";

/** 头像圆标：有头像用头像，没有用首字占位。 */
function AvatarDot({ avatar, name, size }: { avatar?: string | null; name: string; size: string }) {
  return avatar ? (
    <img src={avatar} alt="" className={`${size} shrink-0 rounded-full object-cover`} />
  ) : (
    <span
      className={`${size} shrink-0 place-items-center rounded-full bg-brand-600 font-bold text-white`}
    >
      {(name || "友").trim().slice(0, 1)}
    </span>
  );
}

/** 选人下拉（自定义面板）：原生 select 的选项不能放头像，所以自己画列表。 */
function PersonPicker({
  people,
  value,
  onChange,
}: {
  people: tcb.PublicPeer[];
  value: string | null;
  onChange: (uid: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const current = people.find((p) => p.uid === value);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-28 items-center gap-2 rounded-xl border border-stone-300 bg-white py-2 pr-9 pl-2.5 text-sm text-stone-900 outline-none transition-colors duration-150 hover:border-stone-400 focus:border-brand-500 dark:border-white/15 dark:bg-[#17171a] dark:text-stone-100 sm:w-36"
        aria-expanded={open}
      >
        {current ? (
          <AvatarDot avatar={current.avatar} name={current.nickname} size="size-5 grid" />
        ) : (
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-stone-200 dark:bg-stone-700">
            <Icon name="users" className="size-3 text-stone-500 dark:text-stone-400" />
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-left">{current?.nickname || "全部人"}</span>
        <Icon
          name="down"
          className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-stone-400"
        />
      </button>
      {open ? (
        <div className="absolute left-0 top-full z-20 mt-1 w-44 overflow-hidden rounded-xl border border-stone-200 bg-white py-1 shadow-lg dark:border-white/15 dark:bg-[#17171a]">
          <button
            type="button"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
            className={`flex w-full items-center gap-2 px-3 py-2 text-sm transition hover:bg-stone-100 dark:hover:bg-white/10 ${
              !value
                ? "bg-brand-50 font-medium text-brand-800 dark:bg-brand-900/40 dark:text-brand-300"
                : "text-stone-700 dark:text-stone-200"
            }`}
          >
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-stone-200 dark:bg-stone-700">
              <Icon name="users" className="size-3.5 text-stone-500 dark:text-stone-400" />
            </span>
            全部人
          </button>
          {people.map((p) => (
            <button
              key={p.uid}
              type="button"
              onClick={() => {
                onChange(p.uid);
                setOpen(false);
              }}
              className={`flex w-full items-center gap-2 px-3 py-2 text-sm transition hover:bg-stone-100 dark:hover:bg-white/10 ${
                value === p.uid
                  ? "bg-brand-50 font-medium text-brand-800 dark:bg-brand-900/40 dark:text-brand-300"
                  : "text-stone-700 dark:text-stone-200"
              }`}
            >
              <AvatarDot avatar={p.avatar} name={p.nickname} size="size-6 grid" />
              <span className="min-w-0 flex-1 truncate text-left">{p.nickname || "群友"}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const MEAL_LABELS: Record<string, string> = {
  breakfast: "早餐",
  lunch: "午餐",
  dinner: "晚餐",
  snack: "加餐",
};

function fmtTime(time: number): string {
  const d = new Date(time);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (sameDay) return `今天 ${hm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/** 某周偏移（0=本周，-1=上周）的周一 YYYY-MM-DD。 */
function mondayOf(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7);
  return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate()));
}

/** YYYY-MM-DD 加 n 天。 */
function addDaysStr(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

/** YYYY-MM-DD → 紧凑的 M/D。 */
function fmtWeek(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

/** 动态看哪一类：全部 = 饮食和运动混在一起。 */
type FeedKind = "all" | "diet" | "sport";
/** 要拉的数据类型 */
type DataKind = "diet" | "sport";
/** 榜单看哪一个 */
type BoardTab = "diet" | "sport";
/** 榜单收起时先显示前几名（项目负责人 2026-12-08 改回前 3 名；点「展开全部」才看完整名单和柱状图） */
const BOARD_TOP = 3;
/** 混排后的一行：某一餐，或某一次运动打卡 */
type FeedRow =
  | { kind: "diet"; key: string; time: number; item: tcb.FeedItem }
  | { kind: "sport"; key: string; time: number; item: SportFeedItem };

/** 下拉里的三个选项：字和图标 */
const KIND_META: Record<FeedKind, { label: string; icon: IconName }> = {
  all: { label: "全部", icon: "feed" },
  diet: { label: "只看饮食", icon: "flame" },
  sport: { label: "只看运动", icon: "run" },
};
const KIND_ORDER: FeedKind[] = ["all", "diet", "sport"];

/** 还没有动态时的一句话：按现在看的是哪一类说 */
const EMPTY_TEXT: Record<FeedKind, string> = {
  all: "最近 30 天还没有动态。",
  diet: "最近 30 天还没有动态。",
  sport: "最近 30 天还没有运动动态。",
};

/** 某一类筛选下要看的数据类型 */
const kindsOf = (kind: FeedKind): DataKind[] => (kind === "all" ? ["diet", "sport"] : [kind]);

/** 没选日期时，动态最多显示这么多条（饮食和运动合计） */
const FEED_LIMIT = 24;

/**
 * 把饮食和运动两条列表按时间混在一起，新的在最上面。
 * 要看的类型还没到齐时返回 null（外面显示加载中）；没选日期时只留最新的 FEED_LIMIT 条。
 */
function mixRows(
  diet: tcb.FeedItem[] | null,
  sport: SportFeedItem[] | null,
  kinds: DataKind[],
  limited: boolean,
): FeedRow[] | null {
  if ((kinds.includes("diet") && !diet) || (kinds.includes("sport") && !sport)) return null;
  const list: FeedRow[] = [];
  for (const f of kinds.includes("diet") ? (diet ?? []) : [])
    list.push({ kind: "diet", key: `d${f.entryId}${f.time}`, time: f.time, item: f });
  for (const s of kinds.includes("sport") ? (sport ?? []) : [])
    list.push({ kind: "sport", key: `s${s.id}`, time: s.time, item: s });
  list.sort((a, b) => b.time - a.time);
  return limited ? list.slice(0, FEED_LIMIT) : list;
}

/** 「全部 / 只看饮食 / 只看运动」下拉：外观和旁边的「所有人」一样的胶囊按钮。 */
function KindPicker({ value, onChange }: { value: FeedKind; onChange: (k: FeedKind) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const current = KIND_META[value];
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-28 items-center gap-1.5 rounded-xl border border-stone-300 bg-white py-2 pr-9 pl-2.5 text-sm text-stone-900 outline-none transition-colors duration-150 hover:border-stone-400 focus:border-brand-500 dark:border-white/15 dark:bg-[#17171a] dark:text-stone-100 sm:w-36"
        aria-expanded={open}
        aria-label="看哪一类动态"
      >
        <Icon name={current.icon} className="size-4 text-stone-500 dark:text-stone-400" />
        {current.label}
        <Icon
          name="down"
          className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-stone-400"
        />
      </button>
      {open ? (
        <div className="absolute left-0 top-full z-20 mt-1 w-32 overflow-hidden rounded-xl border border-stone-200 bg-white py-1 shadow-lg dark:border-white/15 dark:bg-[#17171a]">
          {KIND_ORDER.map((k) => {
            const o = KIND_META[k];
            return (
              <button
                key={k}
                type="button"
                onClick={() => {
                  onChange(k);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition hover:bg-stone-100 dark:hover:bg-white/10 ${
                  value === k
                    ? "bg-brand-50 font-medium text-brand-800 dark:bg-brand-900/40 dark:text-brand-300"
                    : "text-stone-700 dark:text-stone-200"
                }`}
              >
                <Icon name={o.icon} className="size-4 text-stone-500 dark:text-stone-400" />
                {o.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** 给图片地址算一个短的 key（图片是长串的 data URL，不适合直接当 key）。 */
function shortKey(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** 卡片底部一行：这一条已有几条评价（根评价 + 回复）+ 入口提示 */
function CardFooter({ commentCount }: { commentCount: number }) {
  return (
    <div className="flex items-center justify-between gap-2 text-xs text-stone-400">
      <span className={commentCount > 0 ? "text-brand-700 dark:text-brand-300" : ""}>
        {commentCount > 0 ? `${commentCount} 条评价` : ""}
      </span>
      <span>详情与评价 →</span>
    </div>
  );
}

/** 动态里的饮食卡片：整张卡片点进去是这一餐的详情和评价。 */
function DietCard({ f }: { f: tcb.FeedItem }) {
  return (
    <button
      type="button"
      onClick={() => go({ name: "entry", uid: f.uid, date: f.dateKey, id: f.entryId })}
      className="card grid w-full gap-2 p-4 text-left transition-colors duration-150 hover:border-stone-300 dark:hover:border-white/25"
    >
      <div className="flex items-center gap-2.5">
        {f.avatar ? (
          <img src={f.avatar} alt="" className="size-9 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-600 text-sm font-bold text-white">
            {(f.nickname || "友").trim().slice(0, 1)}
          </span>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <div className="truncate text-sm font-semibold">{f.nickname || "群友"}</div>
          {isOwner(f.uid) ? <OwnerBadge /> : null}
        </div>
        <div className="text-xs text-stone-500 dark:text-stone-400">
          {MEAL_LABELS[f.mealType] ?? "加餐"} · {fmtTime(f.time)}
        </div>
      </div>
      <div className="text-sm font-medium">{f.title}</div>
      {f.itemNames.length > 0 ? (
        <div className="truncate text-xs text-stone-500 dark:text-stone-400">
          {f.itemNames.join("、")}
        </div>
      ) : null}
      {f.notes ? (
        <div className="text-xs text-stone-500 dark:text-stone-400">备注：{f.notes}</div>
      ) : null}
      {(() => {
        // 同一张图传了两遍只显示一次
        const photos = [...new Set([f.photo, ...f.photos].filter(Boolean) as string[])];
        if (photos.length === 0) return null;
        // 朋友圈式自适应网格：1 张全宽大图，2 张两列方图，3 张以上三列方图
        if (photos.length === 1) {
          return (
            <img
              src={photos[0]}
              alt=""
              loading="lazy"
              className="max-h-44 w-full rounded-lg object-cover"
            />
          );
        }
        return (
          <div className={`grid gap-1.5 ${photos.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
            {photos.map((p) => (
              <img
                key={shortKey(p)}
                src={p}
                alt=""
                loading="lazy"
                className="aspect-square w-full rounded-lg object-cover"
              />
            ))}
          </div>
        );
      })()}
      <CardFooter commentCount={f.commentCount} />
    </button>
  );
}

/** 榜单里的一行数据：两个榜统一成这种样子，右边的数字各自拼好 */
type BoardRowData = { uid: string; nickname: string; avatar: string | null; numbers: ReactNode };

/**
 * 榜单展开的柱状图（手写的，不再引 echarts 图表库）：每群友两根柱子，
 * 青色 = 打卡/运动天数，金色 = 达标/运动次数。横线是刻度，名字在柱子下面，悬停/长按看完整数字。
 */
function BoardChart({
  rows,
  firstName,
  secondName,
}: {
  rows: { uid: string; name: string; first: number; second: number }[];
  /** 青色柱的含义（图例）。 */
  firstName: string;
  /** 金色柱的含义（图例）。 */
  secondName: string;
}) {
  // 刻度取 4 的倍数，网格线整整齐齐；全 0 时也画 4 格的空坐标
  const niceMax = Math.max(
    4,
    Math.ceil(Math.max(...rows.map((r) => Math.max(r.first, r.second))) / 4) * 4,
  );
  const ticks = [0, niceMax / 4, niceMax / 2, (niceMax * 3) / 4, niceMax];
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center justify-center gap-4 text-xs text-stone-500 dark:text-stone-400">
        {[firstName, secondName].map((n, i) => (
          <span key={n} className="flex items-center gap-1.5">
            <span className={`size-2.5 rounded-sm ${i === 0 ? "bg-[#38917f]" : "bg-[#d9a441]"}`} />
            {n}
          </span>
        ))}
      </div>
      <div className="relative h-40 pl-7">
        {ticks.map((t) => (
          <div
            key={t}
            className="absolute border-t border-stone-200/60 dark:border-stone-700/60"
            style={{ left: "1.75rem", right: 0, bottom: `${(t / niceMax) * 100}%` }}
          >
            <span className="num absolute -left-7 -top-2 w-6 text-right text-[10px] text-stone-400">
              {t}
            </span>
          </div>
        ))}
        <div className="flex h-full items-end">
          {rows.map((r) => (
            <div
              key={r.uid}
              className="flex h-full min-w-0 flex-1 items-end justify-center gap-0.5"
              title={`${r.name}：${firstName} ${r.first}，${secondName} ${r.second}`}
            >
              <div
                className="w-2 rounded-t-sm bg-[#38917f]"
                style={{ height: `${(r.first / niceMax) * 100}%` }}
              />
              <div
                className="w-2 rounded-t-sm bg-[#d9a441]"
                style={{ height: `${(r.second / niceMax) * 100}%` }}
              />
            </div>
          ))}
        </div>
      </div>
      <div className="mt-1 flex">
        {rows.map((r) => (
          <div
            key={r.uid}
            className="min-w-0 flex-1 truncate px-0.5 text-center text-[10px] text-stone-400"
            title={r.name}
          >
            {r.name.slice(0, 5)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** 榜单里的一行：名次（前三名金银铜）、头像、昵称（自己那行高亮并标「我」）、右边的数字。点一行进这个人的记录页。 */
function BoardRow({
  row,
  rank,
  self,
  onOpen,
}: {
  row: BoardRowData;
  rank: number;
  self: boolean;
  onOpen: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={`flex w-full items-center gap-2.5 rounded-lg px-1 py-1.5 text-left transition hover:bg-stone-100 dark:hover:bg-white/5 ${
          self ? "bg-brand-50 dark:bg-brand-900/30" : ""
        }`}
      >
        <span
          className={`num w-6 shrink-0 text-center text-sm font-bold ${
            rank === 1
              ? "text-amber-400"
              : rank === 2
                ? "text-stone-400 dark:text-stone-300"
                : rank === 3
                  ? "text-orange-600"
                  : "text-stone-500 dark:text-stone-500"
          }`}
        >
          {rank}
        </span>
        {row.avatar ? (
          <img src={row.avatar} alt="" className="size-7 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-600 text-[11px] font-bold text-white">
            {(row.nickname || "友").trim().slice(0, 1)}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-sm">
          {row.nickname || "群友"}
          {self ? (
            <span className="ml-1 text-xs text-brand-700 dark:text-brand-300">（我）</span>
          ) : null}
        </span>
        <span className="shrink-0 text-xs text-stone-500 dark:text-stone-400">{row.numbers}</span>
      </button>
    </li>
  );
}

/** 动态里的运动卡片：和饮食卡片一个外壳，多一个项目图标，写「运动 · 跑步 · 20:15」。点进去是这一次运动的详情和评价。 */
function SportCard({ f }: { f: SportFeedItem }) {
  const s = sportOf(f.sport);
  // 补记的卡：打卡时刻和归属日期不是同一天
  const backfilled = f.dateKey !== dayKey(new Date(f.time));
  return (
    <button
      type="button"
      onClick={() => go({ name: "sportEntry", uid: f.uid, date: f.dateKey, id: f.id })}
      className="card grid w-full gap-2 p-4 text-left transition-colors duration-150 hover:border-stone-300 dark:hover:border-white/25"
    >
      <div className="flex items-center gap-2.5">
        {f.avatar ? (
          <img src={f.avatar} alt="" className="size-9 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-600 text-sm font-bold text-white">
            {(f.nickname || "友").trim().slice(0, 1)}
          </span>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <div className="truncate text-sm font-semibold">{f.nickname || "群友"}</div>
          {isOwner(f.uid) ? <OwnerBadge /> : null}
        </div>
        <div className="flex items-center gap-1 text-xs text-stone-500 dark:text-stone-400">
          <Icon name={s.icon} className="size-3.5 shrink-0" />
          <span className="truncate">
            运动 · {s.name} · {fmtTime(f.time)}
            {backfilled ? "（补记）" : ""}
          </span>
        </div>
      </div>
      {f.note ? <div className="break-words text-sm font-medium">{f.note}</div> : null}
      {(() => {
        // 第 1 张用 photo（和饮食卡片同一排版）；photo 没有的老数据退回 thumb；同一张图只显示一次
        const photos = [...new Set([f.photo ?? f.thumb, ...f.photos].filter(Boolean) as string[])];
        if (photos.length === 0) return null;
        // 朋友圈式自适应网格：1 张全宽大图，2 张两列方图，3 张以上三列方图
        if (photos.length === 1) {
          return (
            <img
              src={photos[0]}
              alt=""
              loading="lazy"
              className="max-h-44 w-full rounded-lg object-cover"
            />
          );
        }
        return (
          <div className={`grid gap-1.5 ${photos.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
            {photos.map((p) => (
              <img
                key={shortKey(p)}
                src={p}
                alt=""
                loading="lazy"
                className="aspect-square w-full rounded-lg object-cover"
              />
            ))}
          </div>
        );
      })()}
      <CardFooter commentCount={f.commentCount} />
    </button>
  );
}

/** 动态页筛选状态挂在模块级：切去别的页面再回来不重置（会话内保留，刷新浏览器恢复默认）。 */
const feedFilter = {
  uid: null as string | null,
  date: null as string | null,
  boardOpen: true,
  boardTab: "diet" as BoardTab,
  boardExpanded: false,
  kind: "all" as FeedKind,
};

/**
 * 记录流、群友名单、打卡榜缓存在模块级：从详情返回、切页回来时直接用缓存，不发请求；
 * 超过 CACHE_MS 再进页面才在后台重新拉（有旧数据就不转圈）。
 */
const CACHE_MS = 3 * 60_000;
const feedKey = (uid: string | null, date: string | null) => `${uid ?? ""}|${date ?? ""}`;
/** 饮食动态的缓存（按「看谁、看哪天」分开） */
const feedCache = new Map<
  string,
  { uid: string | null; date: string | null; items: tcb.FeedItem[]; at: number }
>();
/** 运动动态的缓存：和饮食分开拉、分开存，只看饮食时不多拉运动 */
const sportCache = new Map<
  string,
  { uid: string | null; date: string | null; items: SportFeedItem[]; at: number }
>();
const peopleCache: { list: tcb.PublicPeer[] | null; at: number } = { list: null, at: 0 };
const boardCache = new Map<string, { rows: tcb.LeaderRow[]; at: number }>();
/** 运动榜的缓存（按周分开）：切到运动榜才拉 */
const sportBoardCache = new Map<string, { rows: SportLeaderRow[]; at: number }>();

/** 正在显示的动态页：缓存里的数字变了时让它们重画一遍。 */
const feedViews = new Set<() => void>();
/** 正在显示的动态页的「静默重拉」：缓存作废时顺手刷新，不用等下次进页面。 */
let feedReload: (() => void) | null = null;
/** 正在显示的动态页的「运动榜静默重拉」：我打了卡或删了卡时用。 */
let boardReload: (() => void) | null = null;

const COMMENT_ADDED = "diary-comment-added";

/** 详情页写了一条评价：缓存里那一条的评价数立刻 +1，回到动态不用手动刷新，也不多发请求。
 *  某一餐的 entry_id 是餐的 id；某一次运动的是 'sport:' + 打卡 id。 */
function onCommentAdded(e: Event) {
  const entryId = (e as CustomEvent<{ entryId?: string | null }>).detail?.entryId;
  if (!entryId) return;
  for (const cached of feedCache.values())
    for (const item of cached.items) if (item.entryId === entryId) item.commentCount += 1;
  for (const cached of sportCache.values())
    for (const item of cached.items) if (`sport:${item.id}` === entryId) item.commentCount += 1;
  for (const update of feedViews) update();
}

/** 我刚打了一次卡：缓存里直接多出这一条（我没公开就不会出现在动态里），回动态不用再拉。 */
function onSportAdded(e: Event) {
  const c = (e as CustomEvent<{ checkin?: SportCheckin }>).detail?.checkin;
  const me = tcb.cloudUser();
  if (!c || !me) return;
  const person = peopleCache.list?.find((p) => p.uid === me.uid);
  if (!person) return;
  const added: SportFeedItem = {
    uid: me.uid,
    nickname: person.nickname,
    avatar: person.avatar,
    id: c.id,
    sport: c.sport,
    note: c.note,
    dateKey: c.dateKey,
    time: c.time,
    thumb: c.thumb,
    // 打卡事件里带的就是第 1 张的链接（thumb 和 photo 存的是同一个链接），多图从 photos 列来
    photo: c.thumb,
    photos: c.photos ?? [],
    commentCount: c.commentCount,
  };
  let changed = false;
  for (const cached of sportCache.values()) {
    // 只改「这次打卡也符合筛选条件」的那几份缓存
    if (cached.uid && cached.uid !== me.uid) continue;
    if (cached.date && cached.date !== c.dateKey) continue;
    if (cached.items.some((x) => x.id === c.id)) continue;
    cached.items = [added, ...cached.items];
    changed = true;
  }
  // 运动榜的数字会变：缓存作废，正开着运动榜就静默重拉
  sportBoardCache.clear();
  boardReload?.();
  if (changed) for (const update of feedViews) update();
}

/** 我删了一次打卡：缓存里去掉这一条。 */
function onSportRemoved(e: Event) {
  const id = (e as CustomEvent<{ id?: string }>).detail?.id;
  if (!id) return;
  let changed = false;
  for (const cached of sportCache.values()) {
    const rest = cached.items.filter((x) => x.id !== id);
    if (rest.length !== cached.items.length) changed = true;
    cached.items = rest;
  }
  // 运动榜的数字会变：缓存作废，正开着运动榜就静默重拉
  sportBoardCache.clear();
  boardReload?.();
  if (changed) for (const update of feedViews) update();
}

/** 我改了一次打卡（项目、备注、照片）：缓存里那一条换成新的内容。日期和时间没变，榜单不用动。 */
function onSportUpdated(e: Event) {
  const c = (e as CustomEvent<{ checkin?: SportCheckin }>).detail?.checkin;
  if (!c) return;
  let changed = false;
  for (const cached of sportCache.values())
    for (const item of cached.items)
      if (item.id === c.id) {
        item.sport = c.sport;
        item.note = c.note;
        item.thumb = c.thumb;
        changed = true;
      }
  if (changed) for (const update of feedViews) update();
}

function onCacheEvent(e: Event) {
  if (e.type === COMMENT_ADDED) onCommentAdded(e);
  else if (e.type === SPORT_CHECKIN_ADDED) onSportAdded(e);
  else if (e.type === SPORT_CHECKIN_REMOVED) onSportRemoved(e);
  else if (e.type === SPORT_CHECKIN_UPDATED) onSportUpdated(e);
}
const CACHE_EVENTS = [
  COMMENT_ADDED,
  SPORT_CHECKIN_ADDED,
  SPORT_CHECKIN_REMOVED,
  SPORT_CHECKIN_UPDATED,
];
// 只挂一个：开发时热更新会重复执行模块，先把上一个模块实例挂的处理函数摘掉，再挂新的
// （否则页面会留着旧实例的处理函数，操作的是旧实例的缓存，数字就不变）
const hookKey = "__diaryFeedCacheHook";
const hookHost = window as unknown as { [hookKey]?: (e: Event) => void };
if (hookHost[hookKey])
  for (const t of CACHE_EVENTS) window.removeEventListener(t, hookHost[hookKey]);
hookHost[hookKey] = onCacheEvent;
for (const t of CACHE_EVENTS) window.addEventListener(t, onCacheEvent);

/** 让记录流缓存作废（下次进动态重新拉；正开着就静默刷新）：别人评价了我的记录时用，免得显示旧的评价数。 */
export function invalidateFeedCache() {
  feedCache.clear();
  sportCache.clear();
  feedReload?.();
}

export function Feed() {
  const { cloud, entries } = useApp();
  // 离线模式动态 = 自己的本机记录流
  const uid = cloud.user?.uid ?? (cloud.localMode ? "local" : undefined);
  // 日历上饮食的红点：有饮食记录的每一天
  const dietMarks = useMemo(() => new Set(entries.map((e) => e.date)), [entries]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** 筛选：只看某人 / 只看某天 / 只看哪一类（可组合）；uid、date 为 null = 不筛选。 */
  const [filterUid, setFilterUidState] = useState(feedFilter.uid);
  const [filterDate, setFilterDateState] = useState(feedFilter.date);
  const [kind, setKindState] = useState<FeedKind>(feedFilter.kind);
  const cacheKey = feedKey(filterUid, filterDate);
  /** 列表数据，连同它对应的筛选条件：条件变了就不拿旧条件的列表充数。 */
  const [data, setData] = useState<{ key: string; items: tcb.FeedItem[] } | null>(() => {
    const cached = feedCache.get(cacheKey);
    return cached ? { key: cacheKey, items: cached.items } : null;
  });
  const [sportData, setSportData] = useState<{ key: string; items: SportFeedItem[] } | null>(() => {
    const cached = sportCache.get(cacheKey);
    return cached ? { key: cacheKey, items: cached.items } : null;
  });
  /** 拉取期间筛选条件可能又变了，回来时据此判断这次结果还作不作数。 */
  const keyRef = useRef(cacheKey);
  keyRef.current = cacheKey;
  /** 筛选人用的公开名单 + 榜单（饮食榜、运动榜）。 */
  const [people, setPeople] = useState<tcb.PublicPeer[] | null>(peopleCache.list);
  const [board, setBoard] = useState<tcb.LeaderRow[] | null>(
    () => boardCache.get(mondayOf())?.rows ?? null,
  );
  const [sportBoard, setSportBoard] = useState<SportLeaderRow[] | null>(
    () => sportBoardCache.get(mondayOf())?.rows ?? null,
  );
  const [boardOpen, setBoardOpenState] = useState(feedFilter.boardOpen);
  /** 榜单看哪一个、有没有展开全部 */
  const [boardTab, setBoardTabState] = useState<BoardTab>(feedFilter.boardTab);
  const [boardExpanded, setBoardExpandedState] = useState(feedFilter.boardExpanded);
  const [weekOffset, setWeekOffset] = useState(0);
  const weekStart = mondayOf(weekOffset);
  /** 同上：周导航很快连点时，只认当前这一周的榜单结果。 */
  const weekRef = useRef(weekStart);
  weekRef.current = weekStart;
  /** 同上：很快地切榜时，只认当前这个榜的结果。 */
  const boardTabRef = useRef(boardTab);
  boardTabRef.current = boardTab;

  // 写通到模块级：组件卸载后选择仍在，切页回来即恢复
  const setFilterUid = (v: string | null) => {
    feedFilter.uid = v;
    setFilterUidState(v);
  };
  const setFilterDate = (v: string | null) => {
    feedFilter.date = v;
    setFilterDateState(v);
  };
  const setBoardOpen = (v: boolean) => {
    feedFilter.boardOpen = v;
    setBoardOpenState(v);
  };
  const setBoardTab = (v: BoardTab) => {
    feedFilter.boardTab = v;
    setBoardTabState(v);
  };
  const setBoardExpanded = (v: boolean) => {
    feedFilter.boardExpanded = v;
    setBoardExpandedState(v);
  };
  const setKind = (v: FeedKind) => {
    feedFilter.kind = v;
    setKindState(v);
  };

  const today = dayKey();

  /**
   * quiet=静默刷新：屏幕上已有旧数据，不转圈，失败也不打断。
   * kinds = 这次要拉哪几类，默认是当前筛选要看的那几类（只看饮食时就不拉运动）。
   */
  async function load(quiet = false, kinds: DataKind[] = kindsOf(kind)) {
    const key = cacheKey;
    if (!quiet) {
      setError(null);
      setRefreshing(true);
    }
    const jobs: Promise<unknown>[] = [];
    if (kinds.includes("diet"))
      jobs.push(
        tcb.getPublicFeed(30, filterUid ?? undefined, filterDate ?? undefined).then((list) => {
          feedCache.set(key, { uid: filterUid, date: filterDate, items: list, at: Date.now() });
          if (key === keyRef.current) setData({ key, items: list });
        }),
      );
    if (kinds.includes("sport"))
      jobs.push(
        fetchSportFeed({
          ...(filterUid ? { uid: filterUid } : {}),
          ...(filterDate ? { date: filterDate } : {}),
        }).then((list) => {
          sportCache.set(key, { uid: filterUid, date: filterDate, items: list, at: Date.now() });
          if (key === keyRef.current) setSportData({ key, items: list });
        }),
      );
    try {
      await Promise.all(jobs);
    } catch (err) {
      if (!quiet) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!quiet) setRefreshing(false);
    }
  }
  function loadPeople() {
    tcb
      .listPublicUsers()
      .then((list) => {
        peopleCache.list = list;
        peopleCache.at = Date.now();
        setPeople(list);
      })
      .catch(() => {});
  }
  /** 拉某一周的榜单。tab = 拉哪个榜（只拉正在看的那个）。 */
  function loadBoard(week: string, tab: BoardTab) {
    // 回来时已经换了周或换了榜：这次结果只进缓存，不动屏幕
    const current = () => week === weekRef.current && tab === boardTabRef.current;
    if (tab === "diet") {
      tcb
        .getWeekLeaderboard(week)
        .then((rows) => {
          boardCache.set(week, { rows, at: Date.now() });
          if (current()) setBoard(rows);
        })
        .catch(() => {
          if (!boardCache.has(week) && current()) setBoard([]);
        });
      return;
    }
    fetchSportLeaderboard(week)
      .then((rows) => {
        sportBoardCache.set(week, { rows, at: Date.now() });
        if (current()) setSportBoard(rows);
      })
      .catch(() => {
        if (!sportBoardCache.has(week) && current()) setSportBoard([]);
      });
  }
  /** 手动刷新：记录流、群友名单、正在看的那个榜一起拉。 */
  function refresh() {
    void load();
    loadPeople();
    if (boardOpen) loadBoard(weekStart, boardTab);
  }

  // 换了筛选条件：这个条件下有缓存就先显示缓存（离线模式全是本机读取，不缓存直接拉最新的）
  useEffect(() => {
    if (cloud.localMode) return;
    const cached = feedCache.get(cacheKey);
    if (cached) setData({ key: cacheKey, items: cached.items });
    const cachedSport = sportCache.get(cacheKey);
    if (cachedSport) setSportData({ key: cacheKey, items: cachedSport.items });
  }, [cacheKey]);

  // 缓存里的数字变了（写了一条评价、自己加或删了一次打卡）：数据已经改好，这里只让屏幕重画
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    feedViews.add(redraw);
    return () => {
      feedViews.delete(redraw);
    };
  }, []);

  // 正开着动态时缓存被作废（别人评价了我的记录）：就地静默刷新。
  // 经 ref 调用：换筛选条件后重拉用的总是最新的条件
  const quietReload = useRef<() => void>(() => {});
  quietReload.current = () => void load(true);
  useEffect(() => {
    feedReload = () => quietReload.current();
    return () => {
      feedReload = null;
    };
  }, []);

  /** 经 ref 调用：筛选条件变了以后，拉取用的总是最新的条件和类型 */
  const loadRef = useRef<(quiet?: boolean, kinds?: DataKind[]) => void>(() => {});
  loadRef.current = (quiet = false, kinds) => void load(quiet, kinds);

  // 进页面（或换筛选、换类型、换账号）：要看的每一类，有缓存且没过期就直接用，缺的才拉
  useEffect(() => {
    if (!uid) return;
    const key = feedKey(filterUid, filterDate);
    const missing: DataKind[] = [];
    let hasOld = false;
    for (const k of kindsOf(kind)) {
      const cached = k === "diet" ? feedCache.get(key) : sportCache.get(key);
      if (cached) hasOld = true;
      // 刚拉过的不重拉；没有的、过期的才拉（离线模式全是本机读取，每次都拉最新的）
      if (!cached || cloud.localMode || Date.now() - cached.at >= CACHE_MS) missing.push(k);
    }
    if (missing.length > 0) loadRef.current(hasOld, missing); // 有旧数据就静默刷新，没有才转圈
  }, [uid, filterUid, filterDate, kind]);

  // 群友名单：进页面时查一次，3 分钟内再进来不重查（经 ref 调用，用的总是最新的拉取函数）
  const loadPeopleRef = useRef<() => void>(() => {});
  loadPeopleRef.current = () => loadPeople();
  useEffect(() => {
    if (peopleCache.list && Date.now() - peopleCache.at < CACHE_MS) return;
    loadPeopleRef.current();
  }, []);

  /** 经 ref 调用：周导航、切榜以后，拉榜单用的总是最新的函数 */
  const loadBoardRef = useRef<(week: string, tab: BoardTab) => void>(() => {});
  loadBoardRef.current = (week, tab) => loadBoard(week, tab);

  // 榜单独立于记录流：跟随周导航重新查询，只拉正在看的那个榜；这一周有缓存就先显示。面板关着时不拉
  useEffect(() => {
    if (!boardOpen || boardTab !== "diet") return;
    const cached = boardCache.get(weekStart);
    if (cached) setBoard(cached.rows);
    if (cached && Date.now() - cached.at < CACHE_MS) return;
    loadBoardRef.current(weekStart, "diet");
  }, [weekStart, boardTab, boardOpen]);

  useEffect(() => {
    if (!boardOpen || boardTab !== "sport") return;
    const cached = sportBoardCache.get(weekStart);
    if (cached) setSportBoard(cached.rows);
    if (cached && Date.now() - cached.at < CACHE_MS) return;
    loadBoardRef.current(weekStart, "sport");
  }, [weekStart, boardTab, boardOpen]);

  // 我打了卡或删了卡：运动榜的数字会变（缓存已作废），正开着运动榜就静默重拉
  useEffect(() => {
    boardReload = () => {
      if (feedFilter.boardOpen && feedFilter.boardTab === "sport")
        loadBoardRef.current(weekRef.current, "sport");
    };
    return () => {
      boardReload = null;
    };
  }, []);

  /**
   * 榜单展开的柱状图数据（渲染在下面的 BoardChart 组件里，不再用 echarts）。
   * 饮食榜 = 打卡天数 / 达标天数；运动榜 = 运动天数 / 运动次数；还在加载或没数据就不画。
   */
  const chartRows =
    boardTab === "diet"
      ? (board ?? []).map((r) => ({
          uid: r.uid,
          name: r.nickname || "群友",
          first: r.logged,
          second: r.onTarget,
        }))
      : (sportBoard ?? []).map((r) => ({
          uid: r.uid,
          name: r.nickname || "群友",
          first: r.days,
          second: r.total,
        }));

  /** 饮食和运动按时间混在一起，新的在最上面；null = 要看的数据还在加载。 */
  const rows = mixRows(
    data?.key === cacheKey ? data.items : null,
    sportData?.key === cacheKey ? sportData.items : null,
    kindsOf(kind),
    !filterDate,
  );

  /** 正在看的那个榜的行（饮食榜、运动榜统一成一种样子，右边的数字各自拼）；null = 还在加载。 */
  const boardRows: BoardRowData[] | null =
    boardTab === "diet"
      ? (board?.map((r) => ({
          uid: r.uid,
          nickname: r.nickname,
          avatar: r.avatar,
          numbers: (
            <>
              打卡{" "}
              <b className={`num ${r.logged ? "text-brand-700 dark:text-brand-400" : ""}`}>
                {r.logged}
              </b>{" "}
              天 · 达标 {r.onTarget} 天
            </>
          ),
        })) ?? null)
      : (sportBoard?.map((r) => ({
          uid: r.uid,
          nickname: r.nickname,
          avatar: r.avatar,
          numbers: (
            <>
              <b className="num text-brand-700 dark:text-brand-400">{r.days}</b> 天 ·{" "}
              <b className="num text-brand-700 dark:text-brand-400">{r.total}</b> 次
            </>
          ),
        })) ?? null);

  if (!cloud.user && !cloud.localMode) {
    return (
      <div className="card mt-2 grid gap-3 text-center">
        <p className="font-medium">登录后才可以查看群友的动态</p>
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => go({ name: "settings" })}>
            去登录
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <PageTitle title="群友动态">
        <Button
          variant="ghost"
          icon="retry"
          disabled={refreshing}
          onClick={refresh}
          aria-label="刷新动态"
        >
          刷新
        </Button>
      </PageTitle>

      {/* 筛选区：第一行 按人（头像下拉）+ 按日期（日历）；第二行 看哪一类 + 本周排行榜和周导航（捆绑成组，窄屏换行也不拆开）。选完带参数精准查询 */}
      <div className="card mb-3 grid gap-2 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <PersonPicker
            people={(people ?? []).filter((p) => !p.hidden)}
            value={filterUid}
            onChange={setFilterUid}
          />
          <CalendarChip
            month={(filterDate ?? today).slice(0, 7)}
            dietMarks={dietMarks}
            max={today}
            onPick={(v) => setFilterDate(v)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <KindPicker value={kind} onChange={setKind} />
          {/* 排行榜开关和周导航捆在一组不换行：日期始终跟「本周排行榜」水平对齐 */}
          <div className="flex items-center gap-2 whitespace-nowrap">
            <button
              type="button"
              className={`chip flex items-center gap-1.5 ${
                boardOpen
                  ? "border-brand-500 text-brand-700 dark:border-brand-500 dark:text-brand-400"
                  : ""
              }`}
              aria-pressed={boardOpen}
              onClick={() => setBoardOpen(!boardOpen)}
            >
              <Icon name="medal" className="size-3.5" />
              本周排行榜
            </button>
            {boardOpen ? (
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setWeekOffset(weekOffset - 1)}
                  aria-label="上一周"
                  className="rounded-lg p-1 text-stone-500 transition hover:bg-stone-200 dark:hover:bg-stone-800"
                >
                  <Icon name="left" className="size-4" />
                </button>
                <span className="text-sm font-semibold">
                  {fmtWeek(weekStart)}~{fmtWeek(addDaysStr(weekStart, 6))}
                </span>
                <button
                  type="button"
                  onClick={() => setWeekOffset(Math.min(0, weekOffset + 1))}
                  aria-label="下一周"
                  aria-disabled={weekOffset >= 0}
                  className={`rounded-lg p-1 text-stone-500 transition hover:bg-stone-200 dark:hover:bg-stone-800 ${
                    weekOffset >= 0 ? "pointer-events-none opacity-30" : ""
                  }`}
                >
                  <Icon name="right" className="size-4" />
                </button>
              </div>
            ) : null}
          </div>
          {filterDate ? (
            <button type="button" className="chip" onClick={() => setFilterDate(null)}>
              日期 {filterDate} ×
            </button>
          ) : null}
          {filterUid || filterDate || kind !== "all" ? (
            <button
              type="button"
              className="ml-auto text-xs text-stone-400 underline dark:text-stone-500"
              onClick={() => {
                setFilterUid(null);
                setFilterDate(null);
                setKind("all");
              }}
            >
              清除全部筛选
            </button>
          ) : null}
        </div>
      </div>

      {boardOpen && boardRows ? (
        <section className="card mb-3 grid gap-3 p-3">
          {/* 饮食榜 | 运动榜：周导航两个榜共用 */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-pressed={boardTab === "diet"}
              onClick={() => setBoardTab("diet")}
              className={`chip ${
                boardTab === "diet"
                  ? "border-brand-500 text-brand-700 dark:border-brand-500 dark:text-brand-400"
                  : ""
              }`}
            >
              饮食榜
            </button>
            <button
              type="button"
              aria-pressed={boardTab === "sport"}
              onClick={() => setBoardTab("sport")}
              className={`chip ${
                boardTab === "sport"
                  ? "border-brand-500 text-brand-700 dark:border-brand-500 dark:text-brand-400"
                  : ""
              }`}
            >
              运动榜
            </button>
          </div>
          {/* 点「展开全部」才显示柱状图 */}
          {boardExpanded && chartRows.length > 0 ? (
            <BoardChart
              rows={chartRows}
              firstName={boardTab === "diet" ? "打卡天数" : "运动天数"}
              secondName={boardTab === "diet" ? "达标天数" : "运动次数"}
            />
          ) : null}
          <div className="flex items-baseline justify-between border-t border-stone-100 px-1 pt-2 dark:border-stone-800">
            <h2 className="text-sm font-semibold">
              {boardTab === "diet" ? "本周打卡榜" : "本周运动榜"}
            </h2>
            <span className="text-xs text-stone-400">
              {boardTab === "diet" ? "打卡天数 · 达标天数" : "运动天数 · 运动次数"}
            </span>
          </div>
          <ul>
            {boardRows.slice(0, boardExpanded ? boardRows.length : BOARD_TOP).map((row, i) => (
              <BoardRow
                key={row.uid}
                row={row}
                rank={i + 1}
                self={row.uid === uid}
                onOpen={() => go({ name: "peers", uid: row.uid, date: today })}
              />
            ))}
          </ul>
          {boardRows.length > 0 ? (
            <button
              type="button"
              onClick={() => setBoardExpanded(!boardExpanded)}
              aria-expanded={boardExpanded}
              className="mx-auto rounded-lg px-3 py-1 text-xs font-medium text-brand-700 transition hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-900/30"
            >
              {!boardExpanded
                ? boardRows.length > BOARD_TOP
                  ? `展开全部（${boardRows.length} 人）▾`
                  : "展开图表 ▾"
                : "收起 ▴"}
            </button>
          ) : null}
        </section>
      ) : null}

      {error ? (
        <div className="card grid gap-3 text-center">
          <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
          <div className="flex justify-center">
            <Button variant="secondary" onClick={() => void load()}>
              重试
            </Button>
          </div>
        </div>
      ) : rows === null ? (
        <div className="grid place-items-center py-16 text-stone-400">
          <Spinner className="size-6" />
        </div>
      ) : rows.length === 0 ? (
        <div className="card text-center text-sm text-stone-500 dark:text-stone-400">
          <p>{filterUid || filterDate ? "该筛选条件下没有找到记录。" : EMPTY_TEXT[kind]}</p>
          {filterUid || filterDate ? (
            <button
              type="button"
              className="mt-1 text-xs text-brand-700 underline dark:text-brand-400"
              onClick={() => {
                setFilterUid(null);
                setFilterDate(null);
              }}
            >
              清除筛选
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="grid gap-3">
          {rows.map((row) =>
            row.kind === "sport" ? (
              <li key={row.key}>
                <SportCard f={row.item} />
              </li>
            ) : (
              <li key={row.key}>
                <DietCard f={row.item} />
              </li>
            ),
          )}
        </ul>
      )}
    </>
  );
}
