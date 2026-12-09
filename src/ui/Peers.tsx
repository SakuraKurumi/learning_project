/** 群友页：互相查看公开的饮食记录和运动打卡、互相评价、接收评价提醒。 */
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { fileToPhotoDataUrl } from "../cloud/avatar";
import {
  type SportCheckin,
  type SportFeedItem,
  fetchAuthor,
  fetchSportFeed,
  fetchSportPhoto,
} from "../cloud/sport";
import * as tcb from "../cloud/tcb";
import { dayKey, relativeDay } from "../data/dates";
import { type Entry, MEAL_TYPES } from "../data/model";
import { entryTotals } from "../data/stats";
import { Lightbox, useLightbox } from "./Lightbox";
import { ConfirmDialog } from "./Confirm";
import { Button, Icon, MacroLine, Notice, Spinner } from "./kit";
import { DateNav } from "./DateNav";
import { invalidateFeedCache } from "./Feed";
import { href, go } from "./router";
import { isOwner, OwnerBadge } from "./OwnerBadge";
import { SPORT_CHECKIN_ADDED, SPORT_CHECKIN_REMOVED, SPORT_CHECKIN_UPDATED } from "./SportSheet";
import { SportBadge, sportOf } from "./sports";
import { useApp } from "./state";

const MEAL_LABELS = { breakfast: "早餐", lunch: "午餐", dinner: "晚餐", snack: "加餐/零食" };

/** 收到的评价被查看后派发，顶栏红点据此熄灭。 */
const FEEDBACK_SEEN = "diary-feedback-seen";

/** 从「收到的评价」点回复带过去的上下文：跳到那一餐的详情页后自动进入回复状态。 */
let pendingReply: {
  rootId: string;
  /** 被点「回复」的那条评论本身：跳转定位用。 */
  scrollId: string;
  name: string;
  indirect: boolean;
  dateKey: string;
  /** 被评价的那一餐（记录 id）。 */
  entryId: string;
} | null = null;

/** 评价落款用的昵称：第一次发之前查一次，之后沿用，省掉每次发评价前的那次请求。 */
let authorNameCache: { uid: string; name: string } | null = null;

/**
 * 「某人某一天的运动」缓存在模块级（键 = 某人|某天）：从运动详情返回、来回切日期时直接用，不发请求；
 * 超过 3 分钟再看才重新拉。
 */
const SPORT_CACHE_MS = 3 * 60_000;
const peerSportCache = new Map<string, { items: SportFeedItem[]; at: number }>();
/** 正在显示的「运动」卡片：我自己打了卡、删了卡或改了卡时让它们更新。 */
const peerSportViews = new Set<() => void>();

function onMySportChanged() {
  const me = tcb.cloudUser();
  if (me)
    for (const key of peerSportCache.keys())
      if (key.startsWith(`${me.uid}|`)) peerSportCache.delete(key);
  for (const update of peerSportViews) update();
}

/** 我改了一次打卡：缓存里那一条换成新的内容。缓存还在，所以卡片不用重拉。 */
function onMySportUpdated(e: Event) {
  const c = (e as CustomEvent<{ checkin?: SportCheckin }>).detail?.checkin;
  if (!c) return;
  for (const cached of peerSportCache.values())
    for (const item of cached.items)
      if (item.id === c.id) {
        item.sport = c.sport;
        item.note = c.note;
        item.thumb = c.thumb;
      }
  for (const update of peerSportViews) update();
}
// 只挂一个：开发时热更新会重复执行模块，先把上一个模块实例挂的处理函数摘掉，再挂新的
const sportHookKey = "__diaryPeerSportHook";
type SportHooks = { changed: () => void; updated: (e: Event) => void };
const sportHookHost = window as unknown as { [sportHookKey]?: SportHooks };
if (sportHookHost[sportHookKey]) {
  window.removeEventListener(SPORT_CHECKIN_ADDED, sportHookHost[sportHookKey].changed);
  window.removeEventListener(SPORT_CHECKIN_REMOVED, sportHookHost[sportHookKey].changed);
  window.removeEventListener(SPORT_CHECKIN_UPDATED, sportHookHost[sportHookKey].updated);
}
sportHookHost[sportHookKey] = { changed: onMySportChanged, updated: onMySportUpdated };
window.addEventListener(SPORT_CHECKIN_ADDED, onMySportChanged);
window.addEventListener(SPORT_CHECKIN_REMOVED, onMySportChanged);
window.addEventListener(SPORT_CHECKIN_UPDATED, onMySportUpdated);

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 催记录的现成话术：点一下填进输入框，可改可自己另写。 */
const NUDGE_PRESETS = [
  "今天吃了啥？快记一下，等你打卡呢～",
  "快交出今天的干饭证据！",
  "再不记录，体重就要替你保密了哦",
  "干饭不记录，减脂两行泪！",
  "今日份餐食还没入账，速速补上～",
  "打卡一时爽，一直打卡一直爽！",
];

export function Avatar({ src, name }: { src: string | null; name: string }) {
  if (src) return <img src={src} alt="" className="size-10 shrink-0 rounded-full object-cover" />;
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-600 text-sm font-bold text-white">
      {(name || "友").trim().slice(0, 1)}
    </span>
  );
}

export function Peers({ uid, date }: { uid?: string | undefined; date?: string | undefined }) {
  const { cloud } = useApp();
  if (!cloud.user) {
    return (
      <div className="card mt-2 grid gap-3 text-center">
        <p className="font-medium">登录后才可以查看群友的记录</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button onClick={() => window.dispatchEvent(new Event("open-login"))}>去登录</Button>
          <Button variant="ghost" onClick={() => go({ name: "day" })}>
            先不登录，继续记录
          </Button>
        </div>
      </div>
    );
  }
  if (uid) return <PeerDiary peerUid={uid} date={date ?? dayKey()} />;
  return <PeerHome />;
}

/** 群友名单 + 收到的评价，两个标签页。 */
function PeerHome() {
  const [tab, setTab] = useState<"peers" | "feedback">("peers");
  const tabs = { peers: "他们的记录", feedback: "收到的评价" } as const;
  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">群友</h1>
        <div
          role="tablist"
          className="grid grid-cols-2 gap-1 rounded-xl bg-stone-100 p-1 text-sm whitespace-nowrap dark:bg-stone-800"
        >
          {(Object.keys(tabs) as Array<keyof typeof tabs>).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`rounded-lg px-3 py-1 font-medium ${tab === t ? "bg-white shadow-sm dark:bg-brand-900/70 dark:text-brand-200" : "text-stone-500"}`}
            >
              {tabs[t]}
            </button>
          ))}
        </div>
      </div>
      {tab === "peers" ? <PeerList /> : <FeedbackList />}
    </>
  );
}

/** 公开了饮食记录的群友卡片列表（自己排最前并标「我」）。群主额外能隐藏/恢复任意群友。 */
function PeerList() {
  const { cloud } = useApp();
  const [peers, setPeers] = useState<tcb.PublicPeer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  /** 群主点了「隐藏」、正在等确认的那一位 */
  const [askHide, setAskHide] = useState<tcb.PublicPeer | null>(null);
  const myUid = cloud.user?.uid;
  const amOwner = isOwner(myUid);
  useEffect(() => {
    let alive = true;
    tcb
      .listPublicUsers()
      .then((list) => alive && setPeers(list))
      .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, []);

  /** 群主隐藏/恢复：改云端标志，就地更新名单，并让动态缓存作废（被隐藏的人从动态里消失）。 */
  async function toggleHidden(p: tcb.PublicPeer) {
    if (busyUid) return;
    setBusyUid(p.uid);
    setError(null);
    try {
      await tcb.setPeerHidden(p.uid, !p.hidden);
      setPeers((cur) =>
        (cur ?? []).map((x) => (x.uid === p.uid ? { ...x, hidden: !p.hidden } : x)),
      );
      invalidateFeedCache();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败，请重试。");
    } finally {
      setBusyUid(null);
    }
  }

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!peers)
    return (
      <div className="grid place-items-center py-16 text-stone-400">
        <Spinner className="size-6" />
      </div>
    );
  // 普通成员看不见被隐藏的账号；群主看得见（淡显 + 恢复按钮）
  const visible = peers.filter((p) => (p.hidden ? amOwner : true));
  if (visible.length === 0)
    return (
      <div className="card text-center text-sm text-stone-500 dark:text-stone-400">
        还没有人公开记录。
      </div>
    );

  const today = dayKey();
  const self = visible.find((p) => p.uid === myUid);
  const others = visible.filter((p) => p.uid !== myUid);
  const selfRow = (p: tcb.PublicPeer, isSelf: boolean) => (
    <a
      key={p.uid}
      href={href({ name: "peers", uid: p.uid, date: today })}
      className={`card flex items-center gap-3 p-4 transition hover:border-brand-400 ${p.hidden ? "opacity-50" : ""}`}
    >
      <Avatar src={p.avatar} name={p.nickname} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-semibold">{p.nickname || "群友"}</span>
          {isOwner(p.uid) ? <OwnerBadge /> : null}
          {isSelf ? (
            <span className="shrink-0 rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
              我
            </span>
          ) : null}
          {p.hidden ? (
            <span className="shrink-0 rounded-full bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-500 dark:bg-white/10 dark:text-stone-400">
              已隐藏
            </span>
          ) : null}
        </div>
        <div className="text-xs text-stone-500 dark:text-stone-400">
          最近记录 {fmtTime(p.updatedAt)}
        </div>
      </div>
      {amOwner && !isSelf ? (
        <button
          type="button"
          disabled={busyUid === p.uid}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            p.hidden ? void toggleHidden(p) : setAskHide(p);
          }}
          className={`shrink-0 rounded-lg border px-2 py-1 text-xs font-medium transition ${
            p.hidden
              ? "border-brand-400 text-brand-700 hover:bg-brand-50 dark:border-brand-500/60 dark:text-brand-300 dark:hover:bg-brand-900/30"
              : "border-stone-300 text-stone-500 hover:border-stone-400 dark:border-white/15 dark:text-stone-400"
          }`}
        >
          {busyUid === p.uid ? "…" : p.hidden ? "恢复" : "隐藏"}
        </button>
      ) : null}
      <Icon name="right" className="size-4 shrink-0 text-stone-400" />
    </a>
  );
  return (
    <div className="grid gap-3">
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {self ? selfRow(self, true) : null}
        {others.map((p) => selfRow(p, false))}
      </div>
      {askHide ? (
        <ConfirmDialog
          title="隐藏这位群友？"
          message="隐藏后所有人看不见 TA 的名单和动态；数据不删除，随时可以恢复。"
          subject={askHide.nickname || "群友"}
          confirmLabel="隐藏"
          onConfirm={() => {
            const target = askHide;
            return toggleHidden(target);
          }}
          onClose={() => setAskHide(null)}
        />
      ) : null}
    </div>
  );
}

/** 「收到的评价」里被评价的是哪一餐：从本机自己的记录里找（新评价才挂在具体某一餐上）。 */
function feedbackTarget(entryId: string, entries: Entry[]): string {
  const entry = entries.find((e) => e.id === entryId);
  if (!entry) return "一餐（记录已删除）";
  return `${MEAL_LABELS[entry.mealType] ?? "一餐"}「${entry.title}」`;
}

/** 这条评价是不是挂在某一次运动打卡上（entry_id = 'sport:' + 打卡 id）；是就返回打卡 id。 */
const sportIdOf = (entryId: string): string | null =>
  entryId.startsWith("sport:") ? entryId.slice(6) : null;

/** 收到的评价：列出别人对我记录的评价，打开即标记已读。 */
function FeedbackList() {
  const { cloud, entries } = useApp();
  const uid = cloud.user?.uid;
  const [items, setItems] = useState<tcb.PublicComment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    (async () => {
      try {
        const list = await tcb.fetchMyFeedback(uid);
        if (!alive) return;
        setItems(list);
        await tcb.markFeedbackSeen(uid);
        window.dispatchEvent(new Event(FEEDBACK_SEEN));
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      alive = false;
    };
  }, [uid]);

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!items)
    return (
      <div className="grid place-items-center py-16 text-stone-400">
        <Spinner className="size-6" />
      </div>
    );
  if (items.length === 0)
    return (
      <div className="card text-center text-sm text-stone-500 dark:text-stone-400">
        还没有收到评价。
      </div>
    );
  return (
    <div className="card grid gap-3 p-4">
      {items.map((c) => (
        <div
          key={c.id}
          className="flex items-start gap-3 border-b border-stone-100 pb-3 last:border-0 last:pb-0 dark:border-stone-800"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-stone-100 text-sm font-bold text-stone-600 dark:bg-stone-800 dark:text-stone-300">
            {(c.authorName || "友").trim().slice(0, 1)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm">
              <span className="font-semibold">{c.authorName || "群友"}</span>
              <span className="text-stone-500 dark:text-stone-400">
                {" "}
                评价了 {relativeDay(c.dateKey, dayKey())} 的
                {c.entryId
                  ? sportIdOf(c.entryId)
                    ? "运动打卡"
                    : feedbackTarget(c.entryId, entries)
                  : "记录"}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-stone-700 dark:text-stone-200">{c.body}</p>
            <div className="mt-1 flex items-center gap-3 text-xs text-stone-400">
              <span>{fmtTime(c.createdAt)}</span>
              <button
                type="button"
                className="underline transition hover:text-brand-600"
                onClick={() => {
                  if (!uid) return;
                  if (c.entryId) {
                    // 新评价挂在某一餐或某一次运动上：直达那一条，并进入回复状态
                    pendingReply = {
                      rootId: c.parentId ?? c.id,
                      scrollId: c.id,
                      name: c.authorName || "群友",
                      indirect: !!c.parentId,
                      dateKey: c.dateKey,
                      entryId: c.entryId,
                    };
                    const sportId = sportIdOf(c.entryId);
                    if (sportId) go({ name: "sportEntry", uid, date: c.dateKey, id: sportId });
                    else go({ name: "entry", uid, date: c.dateKey, id: c.entryId });
                  } else {
                    // 旧评价是按天存的，只能看
                    go({ name: "peers", uid, date: c.dateKey });
                  }
                }}
              >
                {c.entryId ? "回复" : "查看"}
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * 群友某一天记录页里、饮食下面的那张「运动」卡片：这个人这一天打卡的项目、时间、备注、照片缩略图。
 * 点一行进这一次运动的详情和评价，点照片看大图。这一天没有运动就不显示；未来的日子不去查。
 */
function PeerSportCard({ peerUid, date, today }: { peerUid: string; date: string; today: string }) {
  /** 数据只认「当前这个人、这一天」的：换人换日期时不拿上一天充数 */
  const key = `${peerUid}|${date}`;
  const [state, setState] = useState<{ key: string; list: SportFeedItem[] } | null>(() => {
    const cached = peerSportCache.get(key);
    return cached ? { key, list: cached.items } : null;
  });
  const keyRef = useRef(key);
  keyRef.current = key;
  const lb = useLightbox();
  /** 正在看的照片的保存文件名（灯箱的「保存」按钮用） */
  const [photoName, setPhotoName] = useState<string | null>(null);
  /** 经 ref 调用：事件回调里用的总是最新的拉取函数 */
  const loadRef = useRef<() => void>(() => {});

  function load() {
    fetchSportFeed({ uid: peerUid, date })
      .then((list) => {
        peerSportCache.set(key, { items: list, at: Date.now() });
        if (key === keyRef.current) setState({ key, list });
      })
      .catch(() => {
        // 拉不到就不显示这张卡片，不打扰看饮食
        if (key === keyRef.current) setState({ key, list: [] });
      });
  }
  loadRef.current = load;

  useEffect(() => {
    if (date > today) return; // 未来的日子不可能有打卡，不去查
    const cached = peerSportCache.get(key);
    if (cached) {
      setState({ key, list: cached.items });
      if (Date.now() - cached.at < SPORT_CACHE_MS) return;
    }
    loadRef.current();
  }, [key, date, today]);

  // 我自己打了卡、删了卡：正看的恰好是我这一天就重拉（缓存已经作废）；
  // 改了一条：缓存还在，直接换成缓存里的新内容，不重拉
  useEffect(() => {
    const update = () => {
      if (tcb.cloudUser()?.uid !== peerUid) return;
      const cached = peerSportCache.get(keyRef.current);
      if (cached) setState({ key: keyRef.current, list: cached.items });
      else loadRef.current();
    };
    peerSportViews.add(update);
    return () => {
      peerSportViews.delete(update);
    };
  }, [peerUid]);

  /** 点缩略图看大图：先显示缩略图，大图取回来后换上。 */
  async function viewPhoto(c: SportFeedItem) {
    const thumb = c.thumb;
    if (!thumb) return;
    lb.open(thumb);
    try {
      const photo = await fetchSportPhoto(c.id);
      if (photo) lb.show(photo);
    } catch {
      // 大图取不到就看着缩略图
    }
  }

  const list = state?.key === key ? state.list : null;
  if (!list || list.length === 0) return null;

  return (
    <>
      <section className="card mt-4 py-2">
        <div className="flex items-baseline justify-between pt-2">
          <h2 className="text-sm font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400">
            运动
          </h2>
          <span className="text-xs text-stone-400">{list.length} 次</span>
        </div>
        <ul className="divide-y divide-stone-100 dark:divide-stone-800">
          {list.map((c) => {
            const s = sportOf(c.sport);
            // 补记的卡：打卡时刻和归属日期不是同一天
            const backfilled = c.dateKey !== dayKey(new Date(c.time));
            const d = new Date(c.time);
            const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
            return (
              <li key={c.id} className="flex items-center gap-3 py-3">
                <SportBadge code={c.sport} />
                <button
                  type="button"
                  onClick={() => go({ name: "sportEntry", uid: peerUid, date, id: c.id })}
                  className="min-w-0 flex-1 rounded-lg py-0.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                >
                  <div className="truncate text-sm font-medium">
                    {s.name}
                    {c.commentCount > 0 ? (
                      <span className="num ml-2 text-xs font-normal text-brand-700 dark:text-brand-300">
                        {c.commentCount} 条评价
                      </span>
                    ) : null}
                  </div>
                  <div className="truncate text-xs text-stone-500 dark:text-stone-400">
                    {backfilled ? "补记" : hm}
                    {c.note ? ` · ${c.note}` : ""}
                  </div>
                </button>
                {c.thumb ? (
                  <button
                    type="button"
                    aria-label={`看${s.name}的大图`}
                    onClick={() => {
                      setPhotoName(`${s.name}·${c.dateKey}`);
                      void viewPhoto(c);
                    }}
                    className="shrink-0 overflow-hidden rounded-lg transition hover:opacity-90"
                  >
                    <img
                      src={c.thumb}
                      alt=""
                      loading="lazy"
                      className="size-11 rounded-lg object-cover"
                    />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
      {lb.viewing ? <Lightbox src={lb.viewing} save={photoName ?? undefined} onClose={lb.close} /> : null}
    </>
  );
}

/** 某位群友某天的记录（只读）+ 评价区；看自己的时候可点击条目进编辑页。 */
function PeerDiary({ peerUid, date }: { peerUid: string; date: string }) {
  const { cloud } = useApp();
  const self = cloud.user?.uid === peerUid;
  // 数据只认「当前这个人、这一天」的：换人换日期时第一帧就是加载中，
  // 不会先用上一天的数据画一遍再重画（评价区也就不会跟着多拉一次）
  const key = `${peerUid}|${date}`;
  const [state, setState] = useState<{
    key: string;
    info: tcb.PublicDay | null;
    error: string | null;
  } | null>(null);
  const current = state?.key === key ? state : null;
  const info = current?.info ?? null;
  const error = current?.error ?? null;
  const loading = current === null;
  /** 餐的照片点开看大图（和运动照片共用一个灯箱） */
  const lb = useLightbox();
  /** 正在看的照片的保存文件名（灯箱的「保存」按钮用） */
  const [photoName, setPhotoName] = useState<string | null>(null);
  const today = dayKey();
  /** 对方的记录日期集合（TA 的日历标色用）：进页面取近一个月的饮食+运动（2 次轻量查询） */
  const [peerMarks, setPeerMarks] = useState<{
    diet: Set<string>;
    sport: Set<string>;
  } | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all([tcb.getPublicFeed(30, peerUid), fetchSportFeed({ uid: peerUid, days: 30 })])
      .then(([d, s]) => {
        if (!alive) return;
        setPeerMarks({
          diet: new Set(d.map((f) => f.dateKey)),
          sport: new Set(s.map((c) => c.dateKey)),
        });
      })
      .catch(() => {
        if (alive) setPeerMarks({ diet: new Set(), sport: new Set() });
      });
    return () => {
      alive = false;
    };
  }, [peerUid]);

  useEffect(() => {
    let alive = true;
    tcb
      .fetchPublicDay(peerUid, date)
      .then((d) => {
        if (alive) setState({ key, info: d, error: null });
      })
      .catch((err) => {
        if (alive)
          setState({ key, info: null, error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      alive = false;
    };
  }, [peerUid, date, key]);

  const totals = useMemo(() => {
    const t = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
    for (const e of info?.entries ?? []) {
      const et = entryTotals(e);
      t.kcal += et.kcal;
      t.protein += et.protein;
      t.carbs += et.carbs;
      t.fat += et.fat;
    }
    return t;
  }, [info]);

  const name = info?.nickname || "群友";
  /** 点头像看大图，大图里有「保存头像」按钮 */
  const avatar = info?.avatar ?? null;
  const [avatarView, setAvatarView] = useState(false);

  return (
    <>
      <div className="mb-4 flex items-center gap-3">
        <a
          href={href({ name: "peers" })}
          aria-label="返回群友列表"
          className="rounded-lg p-1.5 hover:bg-stone-200 dark:hover:bg-stone-800"
        >
          <Icon name="left" />
        </a>
        {avatar ? (
          <button
            type="button"
            aria-label="查看头像"
            onClick={() => setAvatarView(true)}
            className="shrink-0 rounded-full outline-none select-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <img src={avatar} alt="" className="size-10 rounded-full object-cover" />
          </button>
        ) : (
          <Avatar src={null} name={name} />
        )}
        <div className="min-w-0 flex items-center gap-2">
          <h1 className="truncate text-xl font-bold tracking-tight">
            {self ? "我的记录" : `${name}的记录`}
          </h1>
          {isOwner(peerUid) ? <OwnerBadge /> : null}
          {self ? (
            <span className="shrink-0 rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-bold text-white">
              我
            </span>
          ) : null}
        </div>
      </div>

      <DateNav
        date={date}
        today={today}
        dietMarks={peerMarks?.diet ?? new Set()}
        sportMarks={peerMarks?.sport ?? undefined}
        loading={peerMarks === null}
        hrefFor={(d) => href({ name: "peers", uid: peerUid, date: d })}
      />

      {loading ? (
        <div className="grid place-items-center py-16 text-stone-400">
          <Spinner className="size-6" />
        </div>
      ) : error ? (
        <Notice tone="error">{error}</Notice>
      ) : !info ? (
        <div className="card text-center text-sm text-stone-500 dark:text-stone-400">
          这位群友还没有数据。
        </div>
      ) : (
        <>
          <section className="card flex items-center justify-between gap-3 px-4 py-3">
            <span className="text-sm font-medium">
              {info.entries.length > 0
                ? "这一天的饮食"
                : date > today
                  ? "这天还没到"
                  : "这一天没有饮食记录"}
            </span>
            <MacroLine n={totals} />
          </section>

          <section className="mt-4 flex flex-col gap-4">
            {MEAL_TYPES.map((type) => {
              const list = info.entries.filter((e) => e.mealType === type);
              if (list.length === 0) return null;
              const kcal = list.reduce((s, e) => s + entryTotals(e).kcal, 0);
              return (
                <div key={type} className="card py-2">
                  <div className="flex items-baseline justify-between pt-2">
                    <h2 className="text-sm font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400">
                      {MEAL_LABELS[type]}
                    </h2>
                    <span className="num text-sm text-stone-500">{Math.round(kcal)} 千卡</span>
                  </div>
                  <ul className="divide-y divide-stone-100 dark:divide-stone-800">
                    {list.map((e) => {
                      const t = entryTotals(e);
                      return (
                        <li key={e.id} className="flex items-center gap-3 py-3">
                          {typeof e.photo === "string" || e.photos?.length ? (
                            <div className="flex w-[104px] shrink-0 flex-wrap gap-1.5">
                              {typeof e.photo === "string" && (
                                <button
                                  type="button"
                                  aria-label="查看大图"
                                  onClick={() => {
                                    setPhotoName(`${e.title}·${e.date}`);
                                    lb.open(e.photo as string);
                                  }}
                                  className="shrink-0 cursor-zoom-in overflow-hidden rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                                >
                                  <img
                                    src={e.photo}
                                    alt=""
                                    className="size-11 rounded-lg object-cover"
                                  />
                                </button>
                              )}
                              {/* 同一张图传了两遍只显示一次 */}
                              {[...new Set(e.photos ?? [])].map((p) => (
                                <button
                                  key={p}
                                  type="button"
                                  aria-label="查看大图"
                                  onClick={() => {
                                    setPhotoName(`${e.title}·${e.date}`);
                                    lb.open(p);
                                  }}
                                  className="shrink-0 cursor-zoom-in overflow-hidden rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                                >
                                  <img src={p} alt="" className="size-11 rounded-lg object-cover" />
                                </button>
                              ))}
                            </div>
                          ) : null}
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{e.title}</div>
                            <div className="truncate text-xs text-stone-500 dark:text-stone-400">
                              {e.items.map((i) => i.name).join(", ")}
                            </div>
                            <MacroLine n={t} />
                          </div>
                          <div className="grid shrink-0 justify-items-end gap-0.5">
                            <div className="num text-right font-semibold">
                              {Math.round(t.kcal)}
                              <span className="ml-0.5 text-xs font-normal text-stone-500">
                                千卡
                              </span>
                            </div>
                            {/* 评价挂在每一餐上：点进去看和写 */}
                            <button
                              type="button"
                              aria-label={`评价 ${e.title}`}
                              onClick={() => go({ name: "entry", uid: peerUid, date, id: e.id })}
                              className="flex items-center gap-1 text-xs text-stone-400 transition hover:text-brand-600"
                            >
                              <Icon name="chat" className="size-3.5" />
                              {e.comment_count ? `${e.comment_count} 评价` : "评价"}
                            </button>
                          </div>
                          {self ? (
                            <button
                              type="button"
                              onClick={() => go({ name: "edit", id: e.id })}
                              aria-label={`编辑 ${e.title}`}
                              title="编辑这条记录"
                              className="shrink-0 rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-200 hover:text-brand-700 dark:hover:bg-stone-800 dark:hover:text-brand-400"
                            >
                              <Icon name="edit" className="size-4" />
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </section>

          {/* 饮食下面的「运动」卡片：这一天没有运动就不显示 */}
          <PeerSportCard peerUid={peerUid} date={date} today={today} />

          {date > today ? (
            <section className="card mt-4 p-4 text-center text-sm text-stone-500 dark:text-stone-400">
              <p>这天还没到。</p>
            </section>
          ) : (
            <Comments
              targetUid={peerUid}
              dateKey={date}
              selfView={self}
            />
          )}

          {/* 大图灯箱：餐的照片和运动照片共用；可以一键保存 */}
          {lb.viewing ? (
            <Lightbox src={lb.viewing} save={photoName ?? undefined} onClose={lb.close} />
          ) : null}
        </>
      )}

      {/* 头像大图：里面有「保存头像」按钮 */}
      {avatarView && avatar ? (
        <Lightbox
          src={avatar}
          save={self ? "我的头像" : `${name}的头像`}
          saveLabel="保存头像"
          onClose={() => setAvatarView(false)}
        />
      ) : null}
    </>
  );
}

/**
 * 评价区。给了 entryId = 「这一条的评价区」：只列这一条的评价（某一餐，或某一次运动打卡），输入框写的就是对这一条的评价。
 * 不给 = 当天页底部按天的内容：「催记录」提醒（可回复）和改版前的旧评价（只看不回复），没有输入框。
 *
 * 这一条的主人自己也能写评价（像 QQ 动态可以给自己写评论，项目负责人 2026-12-08 定）。
 * 自己写的评价不会变成提醒：未读红点和「收到的评价」本来就只数、只列别人写的（author_uid ≠ 自己），不用另外处理。
 */
export function Comments({
  targetUid,
  dateKey,
  entryId,
  selfView,
}: {
  targetUid: string;
  dateKey: string;
  entryId?: string | undefined;
  selfView?: boolean | undefined;
}) {
  const { cloud } = useApp();
  const entryMode = !!entryId;
  // 这一条的评价区谁都能写（包括主人自己）；按天的那块自己看自己时不能操作（没人催自己记录）
  const canInteract = entryMode || !selfView;
  const [items, setItems] = useState<tcb.PublicComment[] | null>(null);
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  // 评价作者的头像（uid → 头像）：fetchAuthor 有 3 分钟的名单缓存，不多发请求
  const [avatars, setAvatars] = useState<Record<string, string | null>>({});
  const [replyTo, setReplyTo] = useState<{
    rootId: string;
    scrollId: string;
    name: string;
    indirect: boolean;
  } | null>(null);
  // 回复目标持续高亮（直到取消或发送），输入框就地出现在目标评论下方
  const highlightId = replyTo?.scrollId ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 催记录弹窗：开着没有、框里写的字 */
  const [nudgeOpen, setNudgeOpen] = useState(false);
  const [nudgeText, setNudgeText] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    tcb
      .fetchComments(targetUid, dateKey, entryMode ? entryId : null)
      .then((list) => alive && setItems(list))
      .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, [targetUid, dateKey, entryMode, entryId]);

  // 评价列表到了以后把作者们的头像拿回来（每人 3 分钟只查一次名单）
  useEffect(() => {
    if (!items?.length) return;
    let alive = true;
    const uids = [...new Set(items.map((c) => c.authorUid))];
    void Promise.all(
      uids.map(async (u): Promise<[string, string | null]> => {
        const author = await fetchAuthor(u).catch(() => null);
        return [u, author?.avatar ?? null];
      }),
    ).then((pairs) => {
      if (alive) setAvatars(Object.fromEntries(pairs));
    });
    return () => {
      alive = false;
    };
  }, [items]);

  // 从「收到的评价」点回复跳过来：直接进入对该条评论的回复状态
  useEffect(() => {
    if (pendingReply && pendingReply.entryId === entryId) {
      setReplyTo({
        rootId: pendingReply.rootId,
        scrollId: pendingReply.scrollId,
        name: pendingReply.name,
        indirect: pendingReply.indirect,
      });
      pendingReply = null;
    }
  }, [entryId]);

  // 选定回复目标后：自动滚到那一条评论（持续高亮），回复框就出现在它下面
  useEffect(() => {
    if (!replyTo) return;
    document
      .getElementById(`comment-${replyTo.scrollId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [replyTo]);

  async function post(body: string) {
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      let authorName = cloud.user?.username ?? "";
      if (authorNameCache?.uid === cloud.user?.uid && authorNameCache) {
        authorName = authorNameCache.name;
      } else {
        try {
          const me = await tcb.fetchMe();
          if (me?.nickname) authorName = me.nickname;
        } catch {
          // 拉不到昵称就用用户名
        }
        authorNameCache = cloud.user ? { uid: cloud.user.uid, name: authorName } : null;
      }
      // 回复别人的回复时带上前缀，标明在回复谁（回复都平铺在根评论下）
      const body2 = replyTo?.indirect ? `回复 @${replyTo.name}：${body}` : body;
      const created = await tcb.addComment(targetUid, dateKey, body2, authorName, {
        parentId: replyTo?.rootId ?? null,
        photo,
        entryId: entryMode ? (entryId ?? null) : null,
      });
      setText("");
      setPhoto(null);
      setReplyTo(null);
      // 写入的同时已经拿到新评价，直接接在列表末尾；拿不到才重新拉一遍
      if (created) setItems((prev) => [...(prev ?? []), created]);
      else setItems(await tcb.fetchComments(targetUid, dateKey, entryMode ? entryId : null));
      // 通知动态流：这一餐的评价数 +1，回到动态不用手动刷新
      if (created?.entryId)
        window.dispatchEvent(
          new CustomEvent("diary-comment-added", { detail: { entryId: created.entryId } }),
        );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    const body = text.trim();
    if (!body || busy) return;
    await post(body);
  }

  /** 发送催记录：话术或自己写的字都会作为一条评论发出，对方会收到通知。 */
  async function sendNudge() {
    const body = nudgeText.trim();
    if (!body || busy) return;
    await post(body);
    setNudgeOpen(false);
    setNudgeText("");
  }

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    try {
      setPhoto(await fileToPhotoDataUrl(file));
    } catch {
      setError("图片读取失败，请换一张试试。");
    }
  }

  const roots = (items ?? []).filter((c) => !c.parentId);
  const repliesOf = (id: string) => (items ?? []).filter((c) => c.parentId === id);

  // 离线模式的记录不参与评价（评价要上云）：等所有 hooks 跑完再提前返回
  if (cloud.localMode) {
    return (
      <div className="card mt-2 p-4 text-center text-sm text-stone-500 dark:text-stone-400">
        登录后才能使用评价。
      </div>
    );
  }

  /** 作者头像：有头像显示图片（不再只画首字母圈），没有退回首字母；点一下去 TA 的记录页。 */
  const commentAvatar = (uid: string, name: string, small: boolean) => {
    const src = avatars[uid] ?? null;
    const box = small ? "size-7 text-xs" : "size-9 text-sm";
    return (
      <button
        type="button"
        aria-label={`看${name || "TA"}的记录`}
        title="看 TA 的记录"
        className="shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
        onClick={() => go({ name: "peers", uid })}
      >
        {src ? (
          <img src={src} alt="" className={`${box} rounded-full object-cover`} />
        ) : (
          <span
            className={`grid ${box} place-items-center rounded-full bg-stone-100 font-bold text-stone-600 dark:bg-stone-800 dark:text-stone-300`}
          >
            {(name || "友").trim().slice(0, 1)}
          </span>
        )}
      </button>
    );
  };

  // 评论输入框：非回复时吸底在页面底部；回复时就地出现在目标评论下方
  const composerBody = (
    <div className="grid gap-2">
      {replyTo ? (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-brand-50 px-3 py-1.5 text-xs text-brand-800 dark:bg-brand-900/40 dark:text-brand-200">
          <span>正在回复 {replyTo.name}</span>
          <button type="button" className="underline" onClick={() => setReplyTo(null)}>
            取消
          </button>
        </div>
      ) : null}
      {photo ? (
        <div className="relative w-fit">
          <img src={photo} alt="待发送配图" className="max-h-20 rounded-lg" />
          <button
            type="button"
            aria-label="移除图片"
            className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-stone-900/80 text-white"
            onClick={() => setPhoto(null)}
          >
            <Icon name="close" className="size-3.5" />
          </button>
        </div>
      ) : null}
      <textarea
        className="input min-h-16 w-full resize-none py-2"
        placeholder={replyTo ? `回复 ${replyTo.name}…` : "写评价…"}
        value={text}
        maxLength={200}
        rows={2}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void send();
          }
        }}
      />
      <div className="flex items-center justify-between gap-2">
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void pickPhoto(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <Button
          variant="ghost"
          aria-label="添加图片"
          title="添加图片"
          className="px-2"
          onClick={() => fileInput.current?.click()}
        >
          <Icon name="image" />
        </Button>
        {/* 这里只在出错时显示原因；平时空着，占位把「发送」推到右边 */}
        <span className="flex-1 text-xs text-stone-400">{error}</span>
        <Button busy={busy} disabled={!text.trim()} icon="send" onClick={() => void send()}>
          发送
        </Button>
      </div>
    </div>
  );

  /** 评价正文；replyable = 这条下面显示「回复」。 */
  const renderBody = (c: tcb.PublicComment, isReply: boolean, replyable: boolean) => (
    <div className={isReply ? "min-w-0 flex-1" : "min-w-0 flex-1"}>
      <div className="text-sm">
        <span className="font-semibold">{c.authorName || "群友"}</span>
        {isOwner(c.authorUid) ? <OwnerBadge /> : null}
        {isReply && c.body.startsWith("回复 @") ? (
          <span className="text-stone-500 dark:text-stone-400">
            {c.body.slice(0, c.body.indexOf("：") + 1)}
          </span>
        ) : null}
        <span className="ml-2 text-xs text-stone-400">{fmtTime(c.createdAt)}</span>
      </div>
      <p className="mt-0.5 text-sm break-words text-stone-700 dark:text-stone-200">
        {isReply && c.body.startsWith("回复 @") ? c.body.slice(c.body.indexOf("：") + 1) : c.body}
      </p>
      {c.photo ? (
        <img src={c.photo} alt="评论配图" className="mt-1.5 max-h-44 rounded-lg object-cover" />
      ) : null}
      {replyable ? (
        <button
          type="button"
          className="mt-1 text-xs text-stone-400 transition hover:text-brand-600"
          onClick={() => {
            const rootId = c.parentId ?? c.id;
            setReplyTo({
              rootId,
              scrollId: c.id,
              name: c.authorName || "群友",
              indirect: !!c.parentId,
            });
          }}
        >
          回复
        </button>
      ) : null}
    </div>
  );

  /** 一条根评价和它下面的回复；replyable = 每条下面显示「回复」。 */
  const renderThread = (c: tcb.PublicComment, replyable: boolean) => (
    <li
      key={c.id}
      id={`comment-${c.id}`}
      className={`scroll-mt-24 border-b border-stone-100 pb-4 transition-colors last:border-0 last:pb-0 dark:border-stone-800 ${
        highlightId === c.id
          ? "rounded-xl bg-brand-50 ring-1 ring-brand-400 dark:bg-brand-900/40 dark:ring-brand-600"
          : ""
      }`}
    >
      <div className="flex items-start gap-3 p-1">
        {commentAvatar(c.authorUid, c.authorName, false)}
        {renderBody(c, false, replyable)}
      </div>
      {replyTo?.scrollId === c.id ? (
        <div className="mt-2 rounded-xl bg-brand-50/70 p-2.5 ring-1 ring-brand-200 dark:bg-brand-900/30 dark:ring-brand-800">
          {composerBody}
        </div>
      ) : null}
      {repliesOf(c.id).length > 0 ? (
        <ul className="mt-2.5 grid gap-2.5 pl-12">
          {repliesOf(c.id).map((r) => (
            <Fragment key={r.id}>
              <li
                id={`comment-${r.id}`}
                className={`flex scroll-mt-28 items-start gap-2.5 rounded-xl p-1 transition-colors ${
                  highlightId === r.id
                    ? "bg-brand-50 ring-1 ring-brand-400 dark:bg-brand-900/40 dark:ring-brand-600"
                    : ""
                }`}
              >
                {commentAvatar(r.authorUid, r.authorName, true)}
                {renderBody(r, true, replyable)}
              </li>
              {replyTo?.scrollId === r.id ? (
                <div className="rounded-xl bg-brand-50/70 p-2.5 ring-1 ring-brand-200 dark:bg-brand-900/30 dark:ring-brand-800">
                  {composerBody}
                </div>
              ) : null}
            </Fragment>
          ))}
        </ul>
      ) : null}
    </li>
  );

  // 没有输入框可显示错误时（自己看自己那一天、按天只看的那块），读取失败单独提示
  const composerVisible = replyTo ? true : entryMode && canInteract;

  if (!entryMode) {
    // 当天页：按天的有「催记录」提醒、旧评价，催记录按钮任何时候都能点
    const nudges = roots.filter(
      (c) => c.body === tcb.NUDGE_TEXT || NUDGE_PRESETS.includes(c.body),
    );
    const old = roots.filter((c) => !nudges.includes(c));
    return (
      <>
        {error && !composerVisible ? <Notice tone="error">{error}</Notice> : null}
        {nudges.length > 0 ? (
          <section className="card mt-4 grid gap-3 p-4">
            <h2 className="font-semibold">提醒（{nudges.length}）</h2>
            <ul className="grid gap-4">{nudges.map((c) => renderThread(c, true))}</ul>
          </section>
        ) : null}
        {old.length > 0 ? (
          <section className="card mt-4 grid gap-3 p-4">
            <h2 className="font-semibold">评价（{old.length}）</h2>
            <ul className="grid gap-4">{old.map((c) => renderThread(c, false))}</ul>
          </section>
        ) : null}
        {canInteract ? (
          <section className="card mt-4 p-4">
            <Button
              variant="secondary"
              icon="send"
              onClick={() => {
                setNudgeText("");
                setNudgeOpen(true);
              }}
            >
              催 TA 记录
            </Button>
          </section>
        ) : null}
        {nudgeOpen ? (
          <div
            className="fixed inset-0 z-50 grid place-items-center bg-stone-950/50 p-4"
            onClick={() => setNudgeOpen(false)}
          >
            <div className="card w-full max-w-sm p-4" onClick={(e) => e.stopPropagation()}>
              <h2 className="mb-2 font-semibold">催 TA 记录</h2>
              <div className="flex flex-wrap gap-1.5">
                {NUDGE_PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`chip ${nudgeText === p ? "border-brand-500 text-brand-700 dark:border-brand-500 dark:text-brand-400" : ""}`}
                    onClick={() => setNudgeText(nudgeText === p ? "" : p)}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <textarea
                className="input mt-2"
                rows={3}
                placeholder="也可以自己写一句"
                value={nudgeText}
                onChange={(e) => setNudgeText(e.target.value)}
              />
              <div className="mt-3 flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setNudgeOpen(false)}>
                  取消
                </Button>
                <Button icon="send" busy={busy} disabled={!nudgeText.trim()} onClick={() => void sendNudge()}>
                  发送
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <>
      {error && !composerVisible ? <Notice tone="error">{error}</Notice> : null}
      <section className="card mt-4 grid gap-3 p-4">
        <h2 className="font-semibold">评价（{items?.length ?? 0}）</h2>
        {items && items.length > 0 ? (
          <ul className="grid gap-4">{roots.map((c) => renderThread(c, true))}</ul>
        ) : null}
      </section>

      {/* 非回复状态：输入框吸底在页面底部；回复时就地出现在目标评价下方 */}
      {canInteract && !replyTo ? (
        <div className="sticky bottom-16 z-10 mt-3 sm:bottom-4">
          <div className="card p-3 shadow-lg ring-1 ring-stone-200 dark:ring-stone-800">
            {composerBody}
          </div>
        </div>
      ) : null}
    </>
  );
}
