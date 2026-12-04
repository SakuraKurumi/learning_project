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

export function Feed() {
  const { cloud } = useApp();
  const [items, setItems] = useState<tcb.FeedItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** 筛选：只看某人 / 只看某天（可组合）；null = 不筛选。 */
  const [filterUid, setFilterUid] = useState<string | null>(null);
  const [filterDate, setFilterDate] = useState<string | null>(null);
  /** 筛选人用的公开名单（头像 chips）。 */
  const [people, setPeople] = useState<tcb.PublicPeer[] | null>(null);

  const today = dayKey();

  async function load() {
    setError(null);
    setRefreshing(true);
    try {
      setItems(await tcb.getPublicFeed(30, filterUid ?? undefined, filterDate ?? undefined));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    if (cloud.user) void load();
    // biome-ignore 忽略：筛选条件或登录态变化时重新查询
  }, [cloud.user, filterUid, filterDate]);

  useEffect(() => {
    tcb
      .listPublicUsers()
      .then((list) => setPeople(list))
      .catch(() => {});
  }, []);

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
          onClick={() => void load()}
          aria-label="刷新动态"
        >
          刷新
        </Button>
      </PageTitle>

      {/* 筛选区：按人（头像下拉）+ 按日期（日历），选完带参数精准查询 */}
      <div className="card mb-3 flex flex-wrap items-center gap-2 p-3">
        <PersonPicker people={people ?? []} value={filterUid} onChange={setFilterUid} />
        <CalendarButton date={filterDate ?? today} max={today} onPick={(v) => setFilterDate(v)} />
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
                onClick={() => go({ name: "peers", uid: f.uid, date: f.dateKey })}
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
                <div className="text-right text-xs text-stone-400">查看完整记录 →</div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
