/**
 * 一条运动打卡的详情：照片、备注，下面是这一条的评价区（和某一餐的详情页一样）。
 * 自己的打卡多两个按钮：「编辑」（项目、备注、照片）和「删除」，和某一餐的详情页保持一致。
 */
import { useEffect, useState } from "react";
import { getStoredAvatar } from "../cloud/avatar";
import {
  deleteSportCheckin,
  fetchAuthor,
  fetchSportCheckin,
  type SportAuthor,
  type SportCheckinDetail,
  sportCommentKey,
} from "../cloud/sport";
import { ConfirmDialog } from "./Confirm";
import { Lightbox, useLightbox } from "./Lightbox";
import { Avatar, Comments } from "./Peers";
import { SPORT_CHECKIN_REMOVED, SPORT_CHECKIN_UPDATED, openSportCheckinEdit } from "./SportSheet";
import { Button, Icon, Spinner } from "./kit";
import { canGoBackInApp, go, href } from "./router";
import { clockLabel, dateLabel, isBackfilled, sportOf } from "./sports";
import { useApp } from "./state";
import { localModeEnabled } from "../cloud/tcb";

/** 加载结果连同它是哪一条的：换了一条时不拿上一条充数。 */
type State = {
  key: string;
  item: SportCheckinDetail | null;
  author: SportAuthor | null;
  error: string | null;
};

export function SportDetail({ uid, date, id }: { uid: string; date: string; id: string }) {
  const { cloud } = useApp();
  // 离线模式的运动记录全都是自己的
  const self = localModeEnabled() || cloud.user?.uid === uid;
  const key = `${uid}|${date}|${id}`;
  const [state, setState] = useState<State | null>(null);
  const lb = useLightbox();
  const current = state?.key === key ? state : null;

  useEffect(() => {
    let alive = true;
    // 自己的那条不用查作者；别人的一次把这一条和作者的名字、头像都拿回来
    Promise.all([fetchSportCheckin(id), self ? Promise.resolve(null) : fetchAuthor(uid)])
      .then(([item, author]) => {
        if (alive) setState({ key, item, author, error: null });
      })
      .catch((err) => {
        if (!alive) return;
        setState({
          key,
          item: null,
          author: null,
          error:
            err instanceof TypeError
              ? "网络连接不上，请检查网络后重试。"
              : err instanceof Error
                ? err.message
                : String(err),
        });
      });
    return () => {
      alive = false;
    };
  }, [key, id, uid, self]);

  /** 点了「删除」、正在等确认 */
  const [askRemove, setAskRemove] = useState(false);

  // 在面板里改完这一条：换成新的内容，不重新查
  useEffect(() => {
    const on = (e: Event) => {
      const c = (e as CustomEvent<{ checkin?: SportCheckinDetail }>).detail?.checkin;
      if (!c || c.id !== id) return;
      setState((prev) => (prev?.key === key ? { ...prev, item: c } : prev));
    };
    window.addEventListener(SPORT_CHECKIN_UPDATED, on);
    return () => window.removeEventListener(SPORT_CHECKIN_UPDATED, on);
  }, [id, key]);

  /** 返回：从列表点进来的就回到原来的位置；直接打开本页的退回运动页（自己的）或 TA 那天的记录。 */
  function back() {
    if (canGoBackInApp()) history.back();
    else go(self ? { name: "sport" } : { name: "peers", uid, date }, { replace: true });
  }

  /**
   * 删除：成功后告诉运动页、动态页、群友页这一条没了（它们的缓存当场改好）。
   * 删不掉时确认面板自己留着原因、可以再点，这里不用管。删完回到来的那一页见下面的 onDone。
   */
  async function doRemove(c: SportCheckinDetail) {
    await deleteSportCheckin(c.id);
    window.dispatchEvent(
      new CustomEvent(SPORT_CHECKIN_REMOVED, { detail: { id: c.id, checkin: c } }),
    );
  }

  if (!current) {
    return (
      <div className="grid place-items-center py-16 text-stone-400">
        <Spinner className="size-6" />
      </div>
    );
  }
  if (current.error) {
    return (
      <div className="card mt-2 grid gap-3 text-center">
        <p className="text-sm text-rose-600 dark:text-rose-400">{current.error}</p>
        <div className="flex justify-center">
          <Button variant="secondary" onClick={back}>
            返回
          </Button>
        </div>
      </div>
    );
  }
  const c = current.item;
  if (!c) {
    return (
      <div className="card mt-2 grid gap-3 text-center">
        <p className="text-sm text-stone-500 dark:text-stone-400">
          这条打卡不存在，或者已经被删除了。
        </p>
        <div className="flex justify-center">
          <Button variant="secondary" onClick={back}>
            返回
          </Button>
        </div>
      </div>
    );
  }

  const s = sportOf(c.sport);
  const backfilled = isBackfilled(c);
  const name = self ? "我" : current.author?.nickname || "群友";
  /** 只有自己的打卡有「编辑」「删除」；别人的只能看和写评价 */
  const actions = self ? (
    <>
      <Button variant="secondary" icon="edit" onClick={() => openSportCheckinEdit(c)}>
        编辑
      </Button>
      <Button variant="secondary" icon="trash" onClick={() => setAskRemove(true)}>
        删除
      </Button>
    </>
  ) : null;

  return (
    <>
      {/* 顶部：返回上一页 + 谁打的卡、什么运动 */}
      <div className="mb-4 flex items-center gap-3">
        <a
          href={href({ name: "sport" })}
          aria-label="返回"
          onClick={(e) => {
            e.preventDefault();
            back();
          }}
          className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-200 dark:hover:bg-stone-800"
        >
          <Icon name="left" />
        </a>
        {self ? (
          <Avatar src={getStoredAvatar()} name="我" />
        ) : (
          <Avatar src={current.author?.avatar ?? null} name={name} />
        )}
        <div className="min-w-0">
          <h1 className="truncate text-lg font-bold tracking-tight">
            {name} · {s.name}
            {backfilled ? "（补记）" : ""}
          </h1>
          <div className="text-xs text-stone-500 dark:text-stone-400">
            {dateLabel(c.dateKey)}
            {backfilled ? "" : ` · ${clockLabel(c)}`}
          </div>
        </div>
      </div>

      {/* 没有照片也没有备注时整张卡片不显示（头部已经写了是谁、什么运动、什么时候） */}
      {c.photo || (c.photos?.length ?? 0) > 0 || c.note ? (
        <section className="card grid gap-3 p-4">
          {[c.photo, ...(c.photos ?? [])]
            .filter((p): p is string => !!p)
            .map((p, i) => (
              <button
                key={p.slice(-60)}
                type="button"
                aria-label={`查看大图 ${i + 1}`}
                className="w-full rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                onClick={() => lb.open(p)}
              >
                <img
                  src={p}
                  alt={`运动照片 ${i + 1}`}
                  loading="lazy"
                  className="w-full cursor-zoom-in rounded-xl object-cover"
                />
              </button>
            ))}
          {c.note ? (
            <p className="text-sm break-words text-stone-700 dark:text-stone-200">{c.note}</p>
          ) : null}
          {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
        </section>
      ) : actions ? (
        <div className="flex flex-wrap gap-2">{actions}</div>
      ) : null}
      {/* 这一条的评价区：和某一餐的评价一样，写在这里的就是对这一次运动的评价 */}
      <div className="mt-4">
        <Comments
          targetUid={uid}
          dateKey={c.dateKey}
          entryId={sportCommentKey(c.id)}
          hasEntries
          selfView={self}
        />
      </div>

      {/* 大图灯箱：可以一键保存 */}
      {lb.viewing ? (
        <Lightbox src={lb.viewing} save={`${name}·${s.name}·${c.dateKey}`} onClose={lb.close} />
      ) : null}

      {askRemove ? (
        <ConfirmDialog
          title="删除这条运动打卡？"
          message="删除后无法恢复。"
          subject={s.name}
          onConfirm={() => doRemove(c)}
          // 回到来的那一页：确认面板会等它占的历史层退掉再走，不会一次退两页
          onDone={back}
          onClose={() => setAskRemove(false)}
        />
      ) : null}
    </>
  );
}
