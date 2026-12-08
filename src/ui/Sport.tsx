/**
 * 运动打卡页：我今天的打卡、我的一周、本月统计、我的记录。
 * 前三块在手机第一屏里看得完；数据一次请求拿回，自己打卡或删除后就地更新，不再查。
 */
import { useEffect, useRef, useState } from "react";
import {
  deleteSportCheckin,
  fetchMySport,
  fetchMySportDates,
  fetchSportPhoto,
  type MySport,
  type SportCheckin,
} from "../cloud/sport";
import { addDays, dayKey, formatDay, weekDays, weekStart as mondayOf } from "../data/dates";
import { MonthCalendar } from "./DateNav";
import { Lightbox, useLightbox } from "./Lightbox";
import { go, href } from "./router";
import { ConfirmDialog } from "./Confirm";
import {
  SPORT_CHECKIN_ADDED,
  SPORT_CHECKIN_REMOVED,
  SPORT_CHECKIN_UPDATED,
  openSportCheckin,
} from "./SportSheet";
import { Button, Icon, PageTitle, Spinner } from "./kit";
import { SportBadge, WEEKDAY_LABELS, clockLabel, dateLabel, sportOf } from "./sports";
import { useApp } from "./state";

/** 翻到第几周：0 = 本周。挂在模块级，切去别的页面再回来还在那一周。 */
const view = { weekOffset: 0 };

/** 上一次拉到的数据：从详情页返回、切页回来时直接用，不发请求（1 分钟内）。 */
const CACHE_MS = 60_000;
let cache: {
  uid: string;
  weekStart: string;
  /** 这份数据是按哪个月、哪个「今天」拉的：就地改本月统计时要用 */
  month: string;
  today: string;
  data: MySport;
  extra: SportCheckin[];
  at: number;
} | null = null;

/** 运动页正在屏幕上：这时打卡、删除由本页的函数就地改；不在屏幕上时（在详情页删、改）由下面的监听改缓存。 */
let pageOpen = false;

/** 就地改完后的数据；refetch = 本月统计算不准（那一天的记录没加载全），要重查一次。 */
type CheckinPatch = { my: MySport; extra: SportCheckin[]; refetch: boolean };

/** 去掉一条打卡后的数据：今天的打卡、我的记录、这一周、本月跟着变。weekStart = 这份数据是按哪一周拉的（不给就不动周）。 */
function dropCheckin(
  my: MySport,
  extra: SportCheckin[],
  c: SportCheckin,
  weekStart: string | null,
  today: string,
  month: string,
): CheckinPatch {
  const next: MySport = {
    ...my,
    today: my.today.filter((x) => x.id !== c.id),
    recent: my.recent.filter((x) => x.id !== c.id),
  };
  if (weekStart)
    next.week = my.week
      .map((w) => (w.dateKey === c.dateKey ? { ...w, count: w.count - 1 } : w))
      .filter((w) => w.count > 0);
  let refetch = false;
  if (c.dateKey.startsWith(month)) {
    const left = rowsOn(my, extra, c.dateKey).filter((x) => x.id !== c.id).length;
    if (dayFullyLoaded(my, extra, c.dateKey, today)) {
      next.month = {
        days: Math.max(0, my.month.days - (left === 0 ? 1 : 0)),
        total: Math.max(0, my.month.total - 1),
        bySport: bump(my.month.bySport, c.sport, -1),
      };
    } else {
      refetch = true;
    }
  }
  return { my: next, extra: extra.filter((x) => x.id !== c.id), refetch };
}

/** 改完一条打卡（项目、备注、照片）后的数据：各处换成新的内容。日期和时间没变，所以周、月的天数和总次数都不变；换了项目才动本月各项目的次数。 */
function swapCheckin(
  my: MySport,
  extra: SportCheckin[],
  c: SportCheckin,
  before: SportCheckin,
  month: string,
): CheckinPatch {
  const swap = (x: SportCheckin): SportCheckin =>
    x.id === c.id ? { ...x, sport: c.sport, note: c.note, thumb: c.thumb } : x;
  return {
    my: {
      ...my,
      today: my.today.map(swap),
      recent: my.recent.map(swap),
      month:
        before.sport !== c.sport && c.dateKey.startsWith(month)
          ? { ...my.month, bySport: bump(bump(my.month.bySport, before.sport, -1), c.sport, 1) }
          : my.month,
    },
    extra: extra.map(swap),
    refetch: false,
  };
}

/**
 * 不在运动页的时候发生的变化：
 * - 打了卡：缓存作废，下次进页面重新拉；
 * - 在详情页删了、改了自己的打卡：缓存就地改，下次进页面不用再拉。
 */
// 只挂一个：开发时热更新会重复执行模块，先把上一个模块实例挂的处理函数摘掉
const CHANGED_EVENTS = [SPORT_CHECKIN_ADDED, SPORT_CHECKIN_REMOVED, SPORT_CHECKIN_UPDATED];
const CHANGED_HOOK = "__diarySportChangedHook";
type ChangedHook = { events: string[]; handler: (e: Event) => void };
const changedHost = window as unknown as { [CHANGED_HOOK]?: ChangedHook };
const onChangedAnywhere = (e: Event) => {
  if (!cache) return;
  if (e.type === SPORT_CHECKIN_ADDED) {
    // 页面没加载出来时打了卡（本页来不及就地改）：缓存作废，下次进页面重新拉
    cache.at = 0;
    return;
  }
  // 页面在屏幕上时，删除和修改由本页的函数就地改
  if (pageOpen) return;
  const d = (
    e as CustomEvent<{
      id?: string;
      checkin?: SportCheckin;
      before?: SportCheckin;
    }>
  ).detail;
  if (e.type === SPORT_CHECKIN_REMOVED) {
    // 这一条不在手头加载着的数据里（在没加载到的某一页上），又没带回它的内容：只能下次重查
    const c =
      d?.checkin ??
      unique([...cache.data.recent, ...cache.extra, ...cache.data.today]).find(
        (x) => x.id === d?.id,
      );
    if (!c) {
      cache.at = 0;
      return;
    }
    const r = dropCheckin(cache.data, cache.extra, c, cache.weekStart, cache.today, cache.month);
    // 本月统计算不准时把缓存标成过期：进页面时先用它，再在后台重查一遍
    cache = { ...cache, data: r.my, extra: r.extra, at: r.refetch ? 0 : Date.now() };
    return;
  }
  if (!d?.checkin || !d.before) {
    cache.at = 0;
    return;
  }
  const r = swapCheckin(cache.data, cache.extra, d.checkin, d.before, cache.month);
  cache = { ...cache, data: r.my, extra: r.extra, at: Date.now() };
};
if (changedHost[CHANGED_HOOK])
  for (const t of changedHost[CHANGED_HOOK].events)
    window.removeEventListener(t, changedHost[CHANGED_HOOK].handler);
changedHost[CHANGED_HOOK] = { events: CHANGED_EVENTS, handler: onChangedAnywhere };
for (const t of CHANGED_EVENTS) window.addEventListener(t, onChangedAnywhere);

function unique(list: SportCheckin[]): SportCheckin[] {
  const seen = new Set<string>();
  return list.filter((c) => {
    if (seen.has(c.id)) return false;
    seen.add(c.id);
    return true;
  });
}

const byNewest = (a: SportCheckin, b: SportCheckin) =>
  a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : b.time - a.time;

/** 手头加载着的数据里，某一天的打卡（已去重）。 */
function rowsOn(my: MySport, extra: SportCheckin[], dateKey: string): SportCheckin[] {
  return unique([...my.today, ...my.recent, ...extra]).filter((c) => c.dateKey === dateKey);
}

/**
 * 某一天的打卡是不是已经完整加载在手头。
 * 数据没加载全时，只有今天、以及比最旧一条更新的日子才数得全（记录按日期从近到远一页页加载）。
 */
function dayFullyLoaded(
  my: MySport,
  extra: SportCheckin[],
  dateKey: string,
  today: string,
): boolean {
  if (!my.more) return true;
  if (dateKey === today) return true;
  let oldest: string | undefined;
  for (const c of unique([...my.recent, ...extra])) {
    if (oldest === undefined || c.dateKey < oldest) oldest = c.dateKey;
  }
  return oldest !== undefined && dateKey > oldest;
}

/** 各项目的次数加减一条；减到 0 的去掉，多的在前。 */
function bump(
  list: { sport: string; count: number }[],
  sport: string,
  delta: number,
): { sport: string; count: number }[] {
  const next = list
    .map((s) => (s.sport === sport ? { sport: s.sport, count: Math.max(0, s.count + delta) } : s))
    .filter((s) => s.count > 0);
  if (delta > 0 && !list.some((s) => s.sport === sport)) next.push({ sport, count: 1 });
  return next.sort((a, b) => b.count - a.count || (a.sport < b.sport ? -1 : 1));
}

const fmtWeek = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

function CheckinRow({
  c,
  showDate,
  onOpen,
  onPhoto,
  onDelete,
}: {
  c: SportCheckin;
  showDate: boolean;
  onOpen: (c: SportCheckin) => void;
  onPhoto: (c: SportCheckin) => void;
  onDelete: (c: SportCheckin) => void;
}) {
  const s = sportOf(c.sport);
  return (
    <li className="flex items-center gap-3">
      <SportBadge code={c.sport} />
      <button
        type="button"
        onClick={() => onOpen(c)}
        className="min-w-0 flex-1 rounded-lg py-0.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        {showDate ? (
          <div className="text-xs text-stone-400 dark:text-stone-500">{dateLabel(c.dateKey)}</div>
        ) : null}
        <div className="truncate text-sm font-medium">
          {s.name}
          {c.commentCount > 0 ? (
            <span className="num ml-2 text-xs font-normal text-brand-700 dark:text-brand-300">
              {c.commentCount} 条评价
            </span>
          ) : null}
        </div>
        <div className="truncate text-xs text-stone-500 dark:text-stone-400">
          {clockLabel(c)}
          {c.note ? ` · ${c.note}` : ""}
        </div>
      </button>
      {c.thumb ? (
        <button
          type="button"
          aria-label={`看${s.name}的照片`}
          onClick={() => onPhoto(c)}
          className="shrink-0 overflow-hidden rounded-lg transition hover:opacity-90"
        >
          <img src={c.thumb} alt="" loading="lazy" className="size-11 rounded-lg object-cover" />
        </button>
      ) : null}
      <button
        type="button"
        aria-label={`删除${s.name}这条打卡`}
        onClick={() => onDelete(c)}
        className="shrink-0 rounded-lg p-2 text-stone-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
      >
        <Icon name="trash" className="size-4" />
      </button>
    </li>
  );
}

export function Sport() {
  const { cloud } = useApp();
  // 离线模式固定一个 uid，详情页用它识别「都是我的」
  const uid = cloud.user?.uid ?? (cloud.localMode ? "local" : undefined);
  const today = dayKey();
  const month = today.slice(0, 7);
  const [weekOffset, setWeekOffsetState] = useState(view.weekOffset);
  const weekStart = addDays(mondayOf(today), weekOffset * 7);
  const [data, setData] = useState<MySport | null>(null);
  /** 我的记录第 2 页起的内容 */
  const [extra, setExtra] = useState<SportCheckin[]>([]);
  /** data 是按哪一周拉的：翻周后新数据没回来之前，周卡片里先转圈 */
  const [loadedWeek, setLoadedWeek] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  /** 点了垃圾桶、正在等确认的那一条 */
  const [askRemove, setAskRemove] = useState<SportCheckin | null>(null);
  /** 日历：默认收起，展开时才取打卡日期集合 */
  const [calOpen, setCalOpen] = useState(false);
  const [marks, setMarks] = useState<Set<string> | null>(null);
  /** 正在点开的大图：src 为 null 表示还在取 */
  const [big, setBig] = useState<{ id: string; src: string | null } | null>(null);
  const lb = useLightbox();
  const sentinel = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const fetchingMore = useRef(false);

  const dataRef = useRef(data);
  dataRef.current = data;
  const extraRef = useRef(extra);
  extraRef.current = extra;
  const weekRef = useRef(weekStart);
  weekRef.current = weekStart;
  const uidRef = useRef(uid);
  uidRef.current = uid;

  function setWeekOffset(n: number) {
    view.weekOffset = n;
    setWeekOffsetState(n);
  }

  function showToast(text: string, tone: "info" | "error" = "info") {
    window.clearTimeout(toastTimer.current);
    setToast({ text, tone });
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }

  /** quiet = 静默刷新：屏幕上已有数据，不转圈。 */
  async function load(quiet = false) {
    const ws = weekRef.current;
    if (quiet) setRefreshing(true);
    else {
      setError(null);
      setLoading(true);
    }
    try {
      const d = await fetchMySport(ws, month, today, 0);
      if (ws !== weekRef.current) return;
      setData(d);
      setExtra([]);
      setLoadedWeek(ws);
      cache = {
        uid: uidRef.current ?? "",
        weekStart: ws,
        month,
        today,
        data: d,
        extra: [],
        at: Date.now(),
      };
    } catch (err) {
      if (ws !== weekRef.current) return;
      if (!quiet)
        setError(
          err instanceof TypeError
            ? "网络连接不上，请检查网络后重试。"
            : err instanceof Error
              ? err.message
              : String(err),
        );
    } finally {
      if (ws === weekRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }

  /**
   * 就地改完的数据写回界面和缓存。
   * 改完的数据就是最新的：重新计时，1 分钟内回到本页不用再查（模块级监听刚把缓存标成过期）。
   */
  function commit(next: MySport, nextExtra: SportCheckin[]) {
    setData(next);
    setExtra(nextExtra);
    if (cache) cache = { ...cache, data: next, extra: nextExtra, at: Date.now() };
  }

  /** 打卡成功：今天的打卡、我的记录、本周、本月直接改，不发请求。「已打卡」的提示由打卡面板那层显示。 */
  function applyAdded(c: SportCheckin) {
    const prev = dataRef.current;
    const ex = extraRef.current;
    const ws = weekRef.current;
    // 页面还没加载出来：模块级的监听已经把缓存作废，加载时自然会拿到这一条
    if (!prev) return;
    const next: MySport = {
      ...prev,
      today: c.dateKey === today ? [c, ...prev.today] : prev.today,
      recent: [c, ...prev.recent],
    };
    if (loadedWeek === ws && c.dateKey >= ws && c.dateKey <= addDays(ws, 6)) {
      const i = prev.week.findIndex((w) => w.dateKey === c.dateKey);
      next.week =
        i >= 0
          ? prev.week.map((w, j) => (j === i ? { ...w, count: w.count + 1 } : w))
          : [...prev.week, { dateKey: c.dateKey, count: 1 }].sort((a, b) =>
              a.dateKey < b.dateKey ? -1 : 1,
            );
    }
    let refetch = false;
    if (c.dateKey.startsWith(month)) {
      // 这一天原来有没有打卡，手头的数据数得出来才改月统计；数不出来（比如补记到很久以前）就重查一次
      const had = rowsOn(prev, ex, c.dateKey).length > 0;
      if (had || dayFullyLoaded(prev, ex, c.dateKey, today)) {
        next.month = {
          days: prev.month.days + (had ? 0 : 1),
          total: prev.month.total + 1,
          bySport: bump(prev.month.bySport, c.sport, 1),
        };
      } else {
        refetch = true;
      }
    }
    commit(next, ex);
    if (refetch) window.setTimeout(() => void load(true), 400);
  }

  /** 删除成功：各处的数字跟着减，不发请求。 */
  function applyRemoved(c: SportCheckin) {
    const prev = dataRef.current;
    if (!prev) return;
    // 数据不是按屏幕上这一周拉的（刚翻了周、新数据还没回来）就不动周卡片
    const week = loadedWeek === weekRef.current ? loadedWeek : null;
    const r = dropCheckin(prev, extraRef.current, c, week, today, month);
    commit(r.my, r.extra);
    // 这一天在没加载到的某一页上：去掉以后本月的统计算不准，重查一次
    if (r.refetch) window.setTimeout(() => void load(true), 400);
  }

  /** 改完一条打卡：各处换成新的内容，不发请求。 */
  function applyUpdated(c: SportCheckin, before: SportCheckin) {
    const prev = dataRef.current;
    if (!prev) {
      // 页面还没加载出来：缓存作废，加载时自然是新的
      if (cache) cache.at = 0;
      return;
    }
    const r = swapCheckin(prev, extraRef.current, c, before, month);
    commit(r.my, r.extra);
  }

  async function loadMore() {
    const base = dataRef.current;
    if (!base || fetchingMore.current) return;
    fetchingMore.current = true;
    setLoadingMore(true);
    const ws = weekRef.current;
    try {
      const have = unique([...base.recent, ...extraRef.current]);
      const page = await fetchMySport(ws, month, today, have.length);
      if (ws !== weekRef.current) return;
      const ids = new Set(have.map((c) => c.id));
      const nextExtra = [...extraRef.current, ...page.recent.filter((c) => !ids.has(c.id))];
      const next = page.more ? base : { ...base, more: false };
      setData(next);
      setExtra(nextExtra);
      if (cache) cache = { ...cache, data: next, extra: nextExtra };
    } catch {
      // 加载更多失败不打断：滚到底时会再试
    } finally {
      fetchingMore.current = false;
      setLoadingMore(false);
    }
  }

  /**
   * 删掉一条：成功后页面里的数字和列表当场变，并告诉动态页、群友页这一条从缓存里拿掉（不用再查）。
   * 删不掉时确认面板留着原因、可以再点，这里不用管。
   */
  async function doRemove(c: SportCheckin) {
    await deleteSportCheckin(c.id);
    applyRemoved(c);
    window.dispatchEvent(
      new CustomEvent(SPORT_CHECKIN_REMOVED, { detail: { id: c.id, checkin: c } }),
    );
    showToast(`已删除：${sportOf(c.sport).name}`);
  }

  /** 点缩略图看大图：先显示缩略图，大图取回来后换上。 */
  async function viewPhoto(c: SportCheckin) {
    const thumb = c.thumb;
    if (!thumb) return;
    setBig({ id: c.id, src: null });
    lb.open(thumb);
    try {
      const photo = await fetchSportPhoto(c.id);
      if (photo) {
        setBig({ id: c.id, src: photo });
        lb.show(photo);
      }
    } catch {
      // 大图取不到就看着缩略图
    }
  }

  /** 经 ref 调用：进页面或翻周时用的总是最新的拉取函数。 */
  const loadRef = useRef<(quiet?: boolean) => void>(() => {});
  loadRef.current = (quiet = false) => void load(quiet);

  // 进页面（或换账号、翻周）：有缓存且没过期就直接用，否则拉一次
  useEffect(() => {
    if (!uid) return;
    const cached = cache && cache.uid === uid && cache.weekStart === weekStart ? cache : null;
    if (cached) {
      setData(cached.data);
      setExtra(cached.extra);
      setLoadedWeek(weekStart);
      setLoading(false);
      if (Date.now() - cached.at > CACHE_MS) loadRef.current(true);
    } else if (dataRef.current) {
      loadRef.current(true); // 翻周：页面已有数据，静默重拉
    } else {
      loadRef.current();
    }
  }, [uid, weekStart]);

  // 打卡面板里打卡成功：就地更新
  const applyAddedRef = useRef<(c: SportCheckin) => void>(() => {});
  applyAddedRef.current = (c) => applyAdded(c);
  useEffect(() => {
    const on = (e: Event) => {
      const c = (e as CustomEvent<{ checkin?: SportCheckin }>).detail?.checkin;
      if (c) applyAddedRef.current(c);
    };
    window.addEventListener(SPORT_CHECKIN_ADDED, on);
    return () => window.removeEventListener(SPORT_CHECKIN_ADDED, on);
  }, []);

  // 在别处改了一条打卡：就地更新
  const applyUpdatedRef = useRef<(c: SportCheckin, before: SportCheckin) => void>(() => {});
  applyUpdatedRef.current = (c, before) => applyUpdated(c, before);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ checkin?: SportCheckin; before?: SportCheckin }>).detail;
      if (d?.checkin && d.before) applyUpdatedRef.current(d.checkin, d.before);
    };
    window.addEventListener(SPORT_CHECKIN_UPDATED, on);
    return () => window.removeEventListener(SPORT_CHECKIN_UPDATED, on);
  }, []);

  // 记下「页面在屏幕上」：不在屏幕上时（在详情页删、改），由模块级的监听去改缓存
  useEffect(() => {
    pageOpen = true;
    return () => {
      pageOpen = false;
    };
  }, []);

  // 滚到底自动加载下一页
  const loadMoreRef = useRef(() => {});
  loadMoreRef.current = () => {
    if (dataRef.current?.more) void loadMore();
  };
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(() => loadMoreRef.current(), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const todayList = data?.today ?? [];
  const records = unique([...(data?.recent ?? []), ...extra]).sort(byNewest);
  const weekCounts = new Map((data?.week ?? []).map((w) => [w.dateKey, w.count]));
  const weekTotal = (data?.week ?? []).reduce((sum, w) => sum + w.count, 0);
  const bySport = data?.month.bySport ?? [];
  const maxCount = Math.max(1, ...bySport.map((s) => s.count));
  const openDetail = (c: SportCheckin) => {
    if (uid) go({ name: "sportEntry", uid, date: c.dateKey, id: c.id });
  };

  if (!cloud.user && !cloud.localMode) {
    return (
      <div className="card mt-2 grid gap-3 text-center">
        <p className="font-medium">登录后才能运动打卡</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button onClick={() => window.dispatchEvent(new Event("open-login"))}>去登录</Button>
          <Button variant="ghost" onClick={() => go({ name: "day" })}>
            先不登录，继续记录
          </Button>
        </div>
      </div>
    );
  }

  const navBtn =
    "rounded-lg p-1 text-stone-500 transition hover:bg-stone-200 dark:hover:bg-stone-800";

  return (
    <>
      <PageTitle title="运动打卡" subtitle={formatDay(today)}>
        <Button
          variant="ghost"
          icon="retry"
          busy={refreshing}
          onClick={() => void load(true)}
          aria-label="刷新运动记录"
        >
          刷新
        </Button>
      </PageTitle>

      {error ? (
        <div className="card mb-3 grid gap-3 text-center">
          <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
          <div className="flex justify-center">
            <Button variant="secondary" onClick={() => void load()}>
              重试
            </Button>
          </div>
        </div>
      ) : null}

      <div className="grid gap-3">
        {/* 1. 我今天的打卡 */}
        <section className="card grid gap-3">
          <h2 className="font-semibold">
            我今天的打卡{todayList.length > 0 ? ` · ${todayList.length} 次` : ""}
          </h2>
          {loading ? (
            <div className="grid place-items-center py-6 text-stone-400">
              <Spinner className="size-6" />
            </div>
          ) : todayList.length > 0 ? (
            <ul className="grid gap-2">
              {todayList.slice(0, 3).map((c) => (
                <CheckinRow
                  key={c.id}
                  c={c}
                  showDate={false}
                  onOpen={openDetail}
                  onPhoto={(x) => void viewPhoto(x)}
                  onDelete={setAskRemove}
                />
              ))}
            </ul>
          ) : null}
          {/* 第一屏要放得下前三块：今天打卡很多时只列 3 条 */}
          {todayList.length > 3 ? (
            <p className="text-xs text-stone-400">
              还有 {todayList.length - 3} 次，见下方「我的记录」
            </p>
          ) : null}
          <Button
            variant="accent-outline"
            icon="plus"
            className="w-full"
            onClick={() => openSportCheckin(today)}
          >
            运动打卡
          </Button>
        </section>

        {/* 2. 我的一周 */}
        <section className="card grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">我的一周</h2>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setWeekOffset(weekOffset - 1)}
                aria-label="上一周"
                className={navBtn}
              >
                <Icon name="left" className="size-4" />
              </button>
              <span className="px-0.5 text-xs font-semibold whitespace-nowrap">
                {fmtWeek(weekStart)}~{fmtWeek(addDays(weekStart, 6))}
              </span>
              <button
                type="button"
                onClick={() => setWeekOffset(Math.min(0, weekOffset + 1))}
                aria-label="下一周"
                aria-disabled={weekOffset >= 0}
                className={`${navBtn} ${weekOffset >= 0 ? "pointer-events-none opacity-30" : ""}`}
              >
                <Icon name="right" className="size-4" />
              </button>
              {weekOffset === 0 ? (
                <span className="ml-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700 dark:bg-brand-900/40 dark:text-brand-200">
                  本周
                </span>
              ) : null}
            </div>
          </div>
          {loadedWeek === weekStart ? (
            <>
              <p className="text-sm text-stone-500 dark:text-stone-400">
                {weekOffset === 0 ? "本周" : "这一周"}{" "}
                <b className="num text-stone-900 dark:text-stone-100">{weekCounts.size}</b> 天 ·{" "}
                <b className="num text-stone-900 dark:text-stone-100">{weekTotal}</b> 次
              </p>
              <ol className="grid grid-cols-7 gap-1">
                {weekDays(weekStart).map((d, i) => {
                  const n = weekCounts.get(d) ?? 0;
                  const isToday = d === today;
                  const circle =
                    n > 0
                      ? "bg-brand-600 text-white dark:bg-brand-500 dark:text-stone-950"
                      : isToday
                        ? "border-2 border-dashed border-stone-400 text-stone-400 dark:border-stone-500"
                        : "border border-stone-200 text-stone-300 dark:border-stone-800 dark:text-stone-600";
                  const ring =
                    n > 0 && isToday
                      ? "ring-2 ring-brand-400 ring-offset-2 ring-offset-white dark:ring-offset-stone-900"
                      : "";
                  return (
                    <li key={d} className="grid justify-items-center gap-1">
                      <span
                        className={`num grid size-9 place-items-center rounded-full text-sm font-semibold ${circle} ${ring}`}
                      >
                        {n > 0 ? n : ""}
                      </span>
                      <span className="text-xs text-stone-500 dark:text-stone-400">
                        {WEEKDAY_LABELS[i]}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </>
          ) : (
            <div className="grid place-items-center py-4 text-stone-400">
              <Spinner className="size-5" />
            </div>
          )}
        </section>

        {/* 3. 本月统计 */}
        <section className="card grid gap-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-semibold">本月统计</h2>
            <span className="text-xs text-stone-500 dark:text-stone-400">
              {Number(month.slice(5, 7))}月
            </span>
          </div>
          <p className="text-sm text-stone-500 dark:text-stone-400">
            运动 <b className="num text-stone-900 dark:text-stone-100">{data?.month.days ?? 0}</b>{" "}
            天 · <b className="num text-stone-900 dark:text-stone-100">{data?.month.total ?? 0}</b>{" "}
            次
          </p>
          {bySport.length > 0 ? (
            <ul className="grid gap-2">
              {bySport.map((s) => (
                <li key={s.sport}>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="font-medium">{sportOf(s.sport).name}</span>
                    <span className="num text-stone-500 dark:text-stone-400">{s.count}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-stone-200 dark:bg-stone-800">
                    <div
                      className="h-full rounded-full bg-brand-600 transition-[width] duration-500 dark:bg-brand-400"
                      style={{ width: `${(s.count / maxCount) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        {/* 3.5 日历：点开展开整月，有打卡的日子标色，点某天跳到那天的记录 */}
        <section className="card grid gap-3">
          <button
            type="button"
            className="flex items-center justify-between"
            aria-expanded={calOpen}
            onClick={() => {
              const next = !calOpen;
              setCalOpen(next);
              if (next) {
                // 每次展开都重新取一次日期集合（登录 1 次轻量查询，离线读本机），保证标色是最新的
                setMarks(null);
                fetchMySportDates()
                  .then((set) => setMarks(set))
                  .catch(() => setMarks(new Set()));
              }
            }}
          >
            <h2 className="font-semibold">日历</h2>
            <Icon
              name="down"
              className={`size-4 text-stone-400 transition-transform ${calOpen ? "rotate-180" : ""}`}
            />
          </button>
          {calOpen ? (
            marks ? (
              <MonthCalendar
                month={today.slice(0, 7)}
                marks={marks}
                max={today}
                onPick={(d) => {
                  location.hash = href({ name: "day", date: d });
                }}
              />
            ) : (
              <div className="grid place-items-center py-4 text-stone-400">
                <Spinner className="size-5" />
              </div>
            )
          ) : null}
        </section>

        {/* 4. 我的记录 */}
        <section className="card grid gap-3">
          <h2 className="font-semibold">我的记录</h2>
          {loading ? (
            <div className="grid place-items-center py-6 text-stone-400">
              <Spinner className="size-6" />
            </div>
          ) : records.length > 0 ? (
            <ul className="grid gap-3">
              {records.map((c) => (
                <CheckinRow
                  key={c.id}
                  c={c}
                  showDate
                  onOpen={openDetail}
                  onPhoto={(x) => void viewPhoto(x)}
                  onDelete={setAskRemove}
                />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-stone-500 dark:text-stone-400">还没有运动记录。</p>
          )}
          <div ref={sentinel} />
          {loadingMore ? (
            <div className="grid place-items-center py-2 text-stone-400">
              <Spinner className="size-5" />
            </div>
          ) : data?.more ? null : records.length > 0 ? (
            <p className="text-center text-xs text-stone-400">已经到底了</p>
          ) : null}
        </section>
      </div>

      {/* 删除前先确认：页面内自己画的确认面板（系统自带的在侧边栏浏览器里弹不出来，页面还会卡住） */}
      {askRemove ? (
        <ConfirmDialog
          title="删除这条运动打卡？"
          message="删除后无法恢复。"
          subject={sportOf(askRemove.sport).name}
          onConfirm={() => doRemove(askRemove)}
          onClose={() => setAskRemove(null)}
        />
      ) : null}

      {/* 提示条：已删除 / 操作失败（「已打卡」在打卡面板那层提示，今天页打卡也看得到） */}
      {toast ? (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex justify-center px-4 sm:bottom-8"
          role="status"
        >
          <div
            className={`rounded-full px-4 py-2 text-sm font-medium shadow-lg ${toast.tone === "error" ? "bg-rose-600 text-white" : "bg-stone-900/90 text-white dark:bg-stone-100 dark:text-stone-900"}`}
          >
            {toast.text}
          </div>
        </div>
      ) : null}

      {/* 大图：先显示缩略图，大图取回来后换上 */}
      {lb.viewing ? <Lightbox src={lb.viewing} onClose={lb.close} /> : null}
      {lb.viewing && big && big.src === null ? (
        <div className="pointer-events-none fixed inset-0 z-[60] grid place-items-center">
          <Spinner className="size-8 text-white" />
        </div>
      ) : null}
    </>
  );
}
