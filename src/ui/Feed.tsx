/** 群友动态：公开用户的记录时间流（默认最近 30 天，新→旧；可按人/按日期精准筛选）。 */
import { useEffect, useRef, useState } from "react";
import * as tcb from "../cloud/tcb";
import { dayKey } from "../data/dates";
import { Button, Icon, PageTitle, Spinner } from "./kit";
import { CalendarButton } from "./DateNav";
import { go } from "./router";
import { useApp } from "./state";

/** 头像圆标：有头像用头像，没有用首字占位。 */
function AvatarDot({ avatar, name, size }: { avatar?: string | null; name: string; size: string }) {
  return avatar ? (
    <img src={avatar} alt="" className={`${size} shrink-0 rounded-full object-cover`} />
  ) : (
    <span className={`${size} shrink-0 place-items-center rounded-full bg-brand-600 font-bold text-white`}>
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
        className="flex w-36 items-center gap-2 rounded-xl border border-stone-300 bg-white py-2 pl-2.5 pr-9 text-sm text-stone-900 outline-none transition-colors duration-150 hover:border-stone-400 focus:border-brand-500 dark:border-white/15 dark:bg-[#17171a] dark:text-stone-100"
        aria-expanded={open}
      >
        {current ? (
          <AvatarDot avatar={current.avatar} name={current.nickname} size="size-5 grid" />
        ) : (
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-stone-200 dark:bg-stone-700">
            <Icon name="users" className="size-3 text-stone-500 dark:text-stone-400" />
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-left">
          {current?.nickname || "全部人"}
        </span>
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
              !value ? "bg-brand-50 font-medium text-brand-800 dark:bg-brand-900/40 dark:text-brand-300" : "text-stone-700 dark:text-stone-200"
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
                value === p.uid ? "bg-brand-50 font-medium text-brand-800 dark:bg-brand-900/40 dark:text-brand-300" : "text-stone-700 dark:text-stone-200"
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

/** 动态页筛选状态挂在模块级：切去别的页面再回来不重置（会话内保留，刷新浏览器恢复默认）。 */
const feedFilter = {
  uid: null as string | null,
  date: null as string | null,
  boardOpen: true,
};

/**
 * 记录流、群友名单、打卡榜缓存在模块级：从详情返回、切页回来时直接用缓存，不发请求；
 * 超过 CACHE_MS 再进页面才在后台重新拉（有旧数据就不转圈）。
 */
const CACHE_MS = 3 * 60_000;
const feedKey = (uid: string | null, date: string | null) => `${uid ?? ""}|${date ?? ""}`;
const feedCache = new Map<string, { items: tcb.FeedItem[]; at: number }>();
const peopleCache: { list: tcb.PublicPeer[] | null; at: number } = { list: null, at: 0 };
const boardCache = new Map<string, { rows: tcb.LeaderRow[]; at: number }>();

/** 正在显示的动态页：缓存里的评价数变了时让它们重画一遍。 */
const feedViews = new Set<() => void>();
/** 正在显示的动态页的「静默重拉」：缓存作废时顺手刷新，不用等下次进页面。 */
let feedReload: (() => void) | null = null;

/** 详情页写了一条评价：缓存里那一餐的评价数立刻 +1，回到动态不用手动刷新，也不多发请求。 */
const COMMENT_ADDED = "diary-comment-added";
function onCommentAdded(e: Event) {
  const entryId = (e as CustomEvent<{ entryId?: string | null }>).detail?.entryId;
  if (!entryId) return;
  for (const cached of feedCache.values())
    for (const item of cached.items) if (item.entryId === entryId) item.commentCount += 1;
  for (const update of feedViews) update();
}
// 只挂一个：开发时热更新会重复执行模块，先把上一个模块实例挂的处理函数摘掉，再挂新的
// （否则页面会留着旧实例的处理函数，操作的是旧实例的缓存，数字就不变）
const hookKey = "__diaryFeedCommentHook";
const hookHost = window as unknown as { [hookKey]?: (e: Event) => void };
if (hookHost[hookKey]) window.removeEventListener(COMMENT_ADDED, hookHost[hookKey]);
hookHost[hookKey] = onCommentAdded;
window.addEventListener(COMMENT_ADDED, onCommentAdded);

/** 让记录流缓存作废（下次进动态重新拉；正开着就静默刷新）：别人评价了我的记录时用，免得显示旧的评价数。 */
export function invalidateFeedCache() {
  feedCache.clear();
  feedReload?.();
}

export function Feed() {
  const { cloud } = useApp();
  const uid = cloud.user?.uid;
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** 筛选：只看某人 / 只看某天（可组合）；null = 不筛选。 */
  const [filterUid, setFilterUidState] = useState(feedFilter.uid);
  const [filterDate, setFilterDateState] = useState(feedFilter.date);
  const cacheKey = feedKey(filterUid, filterDate);
  /** 列表数据，连同它对应的筛选条件：条件变了就不拿旧条件的列表充数。 */
  const [data, setData] = useState<{ key: string; items: tcb.FeedItem[] } | null>(() => {
    const cached = feedCache.get(cacheKey);
    return cached ? { key: cacheKey, items: cached.items } : null;
  });
  const items = data?.key === cacheKey ? data.items : null;
  /** 拉取期间筛选条件可能又变了，回来时据此判断这次结果还作不作数。 */
  const keyRef = useRef(cacheKey);
  keyRef.current = cacheKey;
  /** 筛选人用的公开名单 + 本周打卡榜。 */
  const [people, setPeople] = useState<tcb.PublicPeer[] | null>(peopleCache.list);
  const [board, setBoard] = useState<tcb.LeaderRow[] | null>(
    () => boardCache.get(mondayOf())?.rows ?? null,
  );
  const [boardOpen, setBoardOpenState] = useState(feedFilter.boardOpen);
  const chartRef = useRef<HTMLDivElement>(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const weekStart = mondayOf(weekOffset);
  /** 同上：周导航很快连点时，只认当前这一周的榜单结果。 */
  const weekRef = useRef(weekStart);
  weekRef.current = weekStart;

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

  const today = dayKey();

  /** quiet=静默刷新：屏幕上已有旧数据，不转圈，失败也不打断。 */
  async function load(quiet = false) {
    const key = cacheKey;
    if (!quiet) {
      setError(null);
      setRefreshing(true);
    }
    try {
      const list = await tcb.getPublicFeed(30, filterUid ?? undefined, filterDate ?? undefined);
      feedCache.set(key, { items: list, at: Date.now() });
      if (key === keyRef.current) setData({ key, items: list });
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
  function loadBoard(week: string) {
    tcb
      .getWeekLeaderboard(week)
      .then((rows) => {
        boardCache.set(week, { rows, at: Date.now() });
        if (week === weekRef.current) setBoard(rows);
      })
      .catch(() => {
        if (!boardCache.has(week) && week === weekRef.current) setBoard([]);
      });
  }
  /** 手动刷新：记录流、群友名单、打卡榜一起拉。 */
  function refresh() {
    void load();
    loadPeople();
    loadBoard(weekStart);
  }

  // 换了筛选条件：这个条件下有缓存就先显示缓存
  useEffect(() => {
    const cached = feedCache.get(cacheKey);
    if (cached) setData({ key: cacheKey, items: cached.items });
  }, [cacheKey]);

  // 写了一条评价：缓存里的数字已经改好，这里只让屏幕重画
  useEffect(() => {
    const update = () => setData((prev) => (prev ? { ...prev, items: [...prev.items] } : prev));
    feedViews.add(update);
    return () => {
      feedViews.delete(update);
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

  useEffect(() => {
    if (!uid) return;
    const cached = feedCache.get(cacheKey);
    // 刚拉过：直接用缓存，不发请求
    if (cached && Date.now() - cached.at < CACHE_MS) return;
    void load(!!cached); // 有旧数据就静默刷新，没有才转圈
    // biome-ignore lint/correctness/useExhaustiveDependencies: 筛选条件或登录态变化时重新查询
  }, [uid, filterUid, filterDate]);

  useEffect(() => {
    if (peopleCache.list && Date.now() - peopleCache.at < CACHE_MS) return;
    loadPeople();
    // biome-ignore lint/correctness/useExhaustiveDependencies: 只在进入页面时查一次
  }, []);

  // 打卡榜独立于记录流：跟随周导航重新查询；这一周有缓存就先显示
  useEffect(() => {
    const cached = boardCache.get(weekStart);
    if (cached) setBoard(cached.rows);
    if (cached && Date.now() - cached.at < CACHE_MS) return;
    loadBoard(weekStart);
    // biome-ignore lint/correctness/useExhaustiveDependencies: 跟随周导航重新查询
  }, [weekStart]);

  /** 排行榜面板打开时渲染 ECharts 柱状图（按需加载 echarts，不进主包）。 */
  useEffect(() => {
    if (!boardOpen || !board?.length || !chartRef.current) return;
    let chart: { dispose: () => void; resize: () => void; setOption: (o: unknown) => void } | null = null;
    let cancelled = false;
    const onResize = () => chart?.resize();
    (async () => {
      const echarts = await import("echarts");
      if (cancelled || !chartRef.current) return;
      chart = echarts.init(chartRef.current);
      chart.setOption({
        grid: { left: 6, right: 6, top: 26, bottom: 2, containLabel: true },
        tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
        legend: {
          data: ["打卡天数", "达标天数"],
          textStyle: { color: "#a3a3a3", fontSize: 11 },
          top: 0,
        },
        xAxis: {
          type: "category",
          data: board.map((r) => (r.nickname || "群友").slice(0, 5)),
          axisLabel: { color: "#a3a3a3", fontSize: 10, interval: 0, rotate: 28 },
          axisLine: { lineStyle: { color: "rgba(163,163,163,0.4)" } },
        },
        yAxis: {
          type: "value",
          minInterval: 1,
          axisLabel: { color: "#a3a3a3", fontSize: 10 },
          splitLine: { lineStyle: { color: "rgba(163,163,163,0.15)" } },
        },
        series: [
          {
            name: "打卡天数",
            type: "bar",
            data: board.map((r) => r.logged),
            itemStyle: { color: "#38917f", borderRadius: [4, 4, 0, 0] },
            barMaxWidth: 18,
          },
          {
            name: "达标天数",
            type: "bar",
            data: board.map((r) => r.onTarget),
            itemStyle: { color: "#d9a441", borderRadius: [4, 4, 0, 0] },
            barMaxWidth: 18,
          },
        ],
      });
      window.addEventListener("resize", onResize);
    })();
    return () => {
      cancelled = true;
      window.removeEventListener("resize", onResize);
      chart?.dispose();
    };
  }, [boardOpen, board]);

  if (!cloud.user) {
    return (
      <div className="card mt-2 grid gap-3 text-center">
        <p className="font-medium">登录后才可以查看群友的动态</p>
        <p className="text-sm text-stone-500 dark:text-stone-400">
          群友的记录只在小圈子内互相可见。去「设置」登录后再来看看大家吃了什么。
        </p>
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
      <PageTitle title="群友动态" subtitle="公开记录的群友，最近 30 天吃什么">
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

      {/* 筛选区：按人（头像下拉）+ 按日期（日历）+ 本周排行榜开关，选完带参数精准查询 */}
      <div className="card mb-3 flex flex-wrap items-center gap-2 p-3">
        <PersonPicker people={people ?? []} value={filterUid} onChange={setFilterUid} />
        <CalendarButton date={filterDate ?? today} max={today} onPick={(v) => setFilterDate(v)} />
        <button
          type="button"
          className={`chip flex items-center gap-1.5 ${
            boardOpen ? "border-brand-500 text-brand-700 dark:border-brand-500 dark:text-brand-400" : ""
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
        {filterDate ? (
          <button type="button" className="chip" onClick={() => setFilterDate(null)}>
            日期 {filterDate} ×
          </button>
        ) : (
          <span className="text-xs text-stone-400 dark:text-stone-500">
            点日历查任意一天（不选 = 最近 30 天）
          </span>
        )}
        {filterUid || filterDate ? (
          <button
            type="button"
            className="ml-auto text-xs text-stone-400 underline dark:text-stone-500"
            onClick={() => {
              setFilterUid(null);
              setFilterDate(null);
            }}
          >
            清除全部筛选
          </button>
        ) : null}
      </div>

      {boardOpen && board ? (
        <section className="card mb-3 grid gap-3 p-3">
          <div ref={chartRef} className="h-52 w-full" />
          <div className="flex items-baseline justify-between border-t border-stone-100 px-1 pt-2 dark:border-stone-800">
            <h2 className="text-sm font-semibold">本周打卡榜</h2>
            <span className="text-xs text-stone-400">打卡天数 · 达标天数</span>
          </div>
          <ul>
            {board.map((row, i) => (
              <li key={row.uid}>
                <button
                  type="button"
                  onClick={() => go({ name: "peers", uid: row.uid, date: today })}
                  className="flex w-full items-center gap-2.5 rounded-lg px-1 py-1.5 text-left transition hover:bg-stone-100 dark:hover:bg-white/5"
                >
                  <span
                    className={`num w-6 shrink-0 text-center text-sm font-bold ${
                      i === 0
                        ? "text-amber-400"
                        : i === 1
                          ? "text-stone-300"
                          : i === 2
                            ? "text-orange-600"
                            : "text-stone-500 dark:text-stone-500"
                    }`}
                  >
                    {i + 1}
                  </span>
                  {row.avatar ? (
                    <img
                      src={row.avatar}
                      alt=""
                      className="size-7 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-600 text-[11px] font-bold text-white">
                      {(row.nickname || "友").trim().slice(0, 1)}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {row.nickname || "群友"}
                  </span>
                  <span className="shrink-0 text-xs text-stone-500 dark:text-stone-400">
                    打卡 <b className={`num ${row.logged ? "text-brand-700 dark:text-brand-400" : ""}`}>{row.logged}</b> 天 ·
                    达标 {row.onTarget} 天
                  </span>
                </button>
              </li>
            ))}
          </ul>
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
      ) : items === null ? (
        <div className="grid place-items-center py-16 text-stone-400">
          <Spinner className="size-6" />
        </div>
      ) : items.length === 0 ? (
        <div className="card text-center text-sm text-stone-500 dark:text-stone-400">
          <p>
            {filterUid || filterDate
              ? "该筛选条件下没有找到记录。"
              : "最近 30 天还没有动态。"}
          </p>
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
          ) : (
            <p className="mt-1">记一餐并保持「公开」，你的美食就会出现在这里。</p>
          )}
        </div>
      ) : (
        <ul className="grid gap-3">
          {items.map((f) => (
            <li key={f.entryId + f.time}>
              <button
                type="button"
                onClick={() =>
                  go({ name: "entry", uid: f.uid, date: f.dateKey, id: f.entryId })
                }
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
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{f.nickname || "群友"}</div>
                    <div className="text-xs text-stone-500 dark:text-stone-400">
                      {MEAL_LABELS[f.mealType] ?? "加餐"} · {fmtTime(f.time)}
                    </div>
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
                  const photos = [f.photo, ...f.photos].filter(Boolean) as string[];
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
                      {photos.map((p, i) => (
                        <img
                          key={i}
                          src={p}
                          alt=""
                          loading="lazy"
                          className="aspect-square w-full rounded-lg object-cover"
                        />
                      ))}
                    </div>
                  );
                })()}
                <div className="flex items-center justify-between gap-2 text-xs text-stone-400">
                  {/* 这一餐已有几条评价（根评价 + 回复） */}
                  <span className={f.commentCount > 0 ? "text-brand-700 dark:text-brand-300" : ""}>
                    {f.commentCount > 0 ? `${f.commentCount} 条评价` : ""}
                  </span>
                  <span>详情与评价 →</span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
