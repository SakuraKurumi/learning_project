/** 单条记录详情：动态流点进来的大图 + 营养明细，下方是这一餐的评价区。 */
import { useEffect, useMemo, useState } from "react";
import * as tcb from "../cloud/tcb";
import { entryTotals } from "../data/stats";
import { Avatar, Comments } from "./Peers";
import { Button, Icon, Spinner } from "./kit";
import { canGoBackInApp, go, href } from "./router";
import { useApp } from "./state";

const MEAL_LABELS: Record<string, string> = {
  breakfast: "早餐",
  lunch: "午餐",
  dinner: "晚餐",
  snack: "加餐/零食",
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

export function EntryDetail({ uid, date, id }: { uid: string; date: string; id: string }) {
  const { cloud } = useApp();
  const [info, setInfo] = useState<tcb.PublicDay | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 大图灯箱占一层浏览器历史：系统返回先关大图，不会直接跳出本页
  const [viewing, setViewing] = useState<string | null>(null);
  const self = cloud.user?.uid === uid;

  /** 返回：从列表点进来的就回到原来的位置；直接打开本页的退到动态列表。 */
  function back() {
    if (canGoBackInApp()) history.back();
    else go({ name: "feed" }, { replace: true });
  }
  function openLightbox(photo: string) {
    // 个别环境禁止加历史层：大图照常打开，只是系统返回会直接离开本页
    try {
      history.pushState({ lightbox: true }, "");
    } catch {
      // 忽略
    }
    setViewing(photo);
  }
  function closeLightbox() {
    setViewing(null);
    // 把灯箱那一层退掉，否则下次返回会多退一步
    if (history.state?.lightbox) history.back();
  }
  useEffect(() => {
    // 系统返回关掉灯箱时，历史层已经被退掉，这里只收界面
    const onPop = () => {
      if (!history.state?.lightbox) setViewing(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    tcb
      .fetchPublicDay(uid, date)
      .then((d) => {
        if (!alive) return;
        setInfo(d);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [uid, date]);

  const entry = useMemo(
    () => info?.entries.find((e) => e.id === id),
    [info, id],
  );
  const name = info?.nickname || "群友";

  if (loading) {
    return (
      <div className="grid place-items-center py-16 text-stone-400">
        <Spinner className="size-6" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="card mt-2 grid gap-3 text-center">
        <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => go({ name: "peers", uid, date })}>
            返回重试
          </Button>
        </div>
      </div>
    );
  }
  if (!entry) {
    return (
      <div className="card mt-2 grid gap-3 text-center">
        <p className="text-sm text-stone-500 dark:text-stone-400">
          该记录不存在或未被公开（可能已删除）。
        </p>
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => go({ name: "peers", uid, date })}>
            返回 {name} 的当天记录
          </Button>
        </div>
      </div>
    );
  }

  const t = entryTotals(entry);
  const photos = [entry.photo, ...(entry.photos ?? [])].filter(
    (p): p is string => p !== undefined && p !== null,
  );

  return (
    <>
      {/* 顶部：返回上一页 + 作者 */}
      <div className="mb-4 flex items-center gap-3">
        <a
          href={href({ name: "feed" })}
          aria-label="返回"
          onClick={(e) => {
            e.preventDefault();
            back();
          }}
          className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-200 dark:hover:bg-stone-800"
        >
          <Icon name="left" />
        </a>
        <Avatar src={info?.avatar ?? null} name={name} />
        <div className="min-w-0">
          <h1 className="truncate text-lg font-bold tracking-tight">
            {self ? "我" : name} · {MEAL_LABELS[entry.mealType] ?? "加餐"}
          </h1>
          <div className="text-xs text-stone-500 dark:text-stone-400">{fmtTime(entry.time)}</div>
        </div>
      </div>

      <section className="card grid gap-3 p-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">{entry.title}</h2>
          <span className="num shrink-0 text-lg font-bold text-brand-700 dark:text-brand-400">
            {Math.round(t.kcal)}
            <span className="ml-0.5 text-xs font-normal text-stone-500">千卡</span>
          </span>
        </div>
        {photos.length ? (
          <div className="grid gap-2">
            {photos.map((p, i) => (
              <img
                key={i}
                src={p}
                alt=""
                loading="lazy"
                className="w-full cursor-zoom-in rounded-xl object-cover"
                onClick={() => openLightbox(p)}
              />
            ))}
          </div>
        ) : null}
        <ul className="grid gap-1.5">
          {entry.items.map((it, i) => (
            <li key={i} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0">
                <b className="font-medium">{it.name}</b>
                {it.quantity ? <span className="text-stone-500 dark:text-stone-400"> · {it.quantity}</span> : null}
              </span>
              <span className="num shrink-0 text-xs text-stone-500 dark:text-stone-400">
                {Math.round(it.kcal)} 千卡
              </span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-stone-100 pt-2 text-xs dark:border-stone-800">
          <span>蛋白 <b className="num">{Math.round(t.protein)}</b> g</span>
          <span>碳水 <b className="num">{Math.round(t.carbs)}</b> g</span>
          <span>脂肪 <b className="num">{Math.round(t.fat)}</b> g</span>
        </div>
        {entry.notes ? (
          <p className="rounded-xl bg-stone-100 p-3 text-sm text-stone-600 dark:bg-white/5 dark:text-stone-300">
            备注：{entry.notes}
          </p>
        ) : null}
        {self ? (
          <Button
            variant="secondary"
            icon="edit"
            onClick={() => go({ name: "edit", id: entry.id })}
          >
            编辑这条记录
          </Button>
        ) : null}
      </section>

      {/* 这一餐的评价区：评价挂在具体某一餐上，这里写的就是对这一餐的评价 */}
      <div className="mt-4">
        <Comments
          targetUid={uid}
          dateKey={date}
          entryId={id}
          hasEntries={(info?.entries.length ?? 0) > 0}
          selfView={self}
        />
      </div>

      {/* 大图灯箱 */}
      {viewing ? (
        <div
          role="button"
          tabIndex={0}
          className="fixed inset-0 z-50 grid cursor-zoom-out place-items-center bg-stone-950/90 p-4"
          onClick={closeLightbox}
          onKeyDown={(e) => e.key === "Escape" && closeLightbox()}
        >
          <img
            src={viewing}
            alt="查看大图"
            className="max-h-full max-w-full rounded-xl object-contain"
          />
        </div>
      ) : null}
    </>
  );
}
