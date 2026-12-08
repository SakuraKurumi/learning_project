/** 一条运动打卡的详情：照片、备注，下面是这一条的评价区（和某一餐的详情页一样）。 */
import { useEffect, useState } from "react";
import { getStoredAvatar } from "../cloud/avatar";
import {
  fetchAuthor,
  fetchSportCheckin,
  type SportAuthor,
  type SportCheckinDetail,
  sportCommentKey,
} from "../cloud/sport";
import { Lightbox, useLightbox } from "./Lightbox";
import { Avatar, Comments } from "./Peers";
import { Button, Icon, Spinner } from "./kit";
import { canGoBackInApp, go, href } from "./router";
import { clockLabel, dateLabel, isBackfilled, sportOf } from "./sports";
import { useApp } from "./state";

/** 加载结果连同它是哪一条的：换了一条时不拿上一条充数。 */
type State = {
  key: string;
  item: SportCheckinDetail | null;
  author: SportAuthor | null;
  error: string | null;
};

export function SportDetail({ uid, date, id }: { uid: string; date: string; id: string }) {
  const { cloud } = useApp();
  const self = cloud.user?.uid === uid;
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

  /** 返回：从列表点进来的就回到原来的位置；直接打开本页的退回运动页（自己的）或 TA 那天的记录。 */
  function back() {
    if (canGoBackInApp()) history.back();
    else go(self ? { name: "sport" } : { name: "peers", uid, date }, { replace: true });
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

      <section className="card grid gap-3 p-4">
        {c.photo ? (
          <button
            type="button"
            aria-label="查看大图"
            className="w-full rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
            onClick={() => {
              const photo = c.photo;
              if (photo) lb.open(photo);
            }}
          >
            <img
              src={c.photo}
              alt="运动照片"
              className="w-full cursor-zoom-in rounded-xl object-cover"
            />
          </button>
        ) : null}
        {c.note ? (
          <p className="text-sm break-words text-stone-700 dark:text-stone-200">{c.note}</p>
        ) : null}
        {!c.photo && !c.note ? (
          <p className="text-sm text-stone-500 dark:text-stone-400">这次没有写备注，也没有照片。</p>
        ) : null}
      </section>

      {/* 这一条的评价区：和某一餐的评价一样，写在这里的就是对这一次运动的评价 */}
      <div className="mt-4">
        <Comments
          targetUid={uid}
          dateKey={c.dateKey}
          entryId={sportCommentKey(c.id)}
          hasEntries
          selfView={self}
          emptyText="还没有评价。夸夸TA这次运动吧。"
        />
      </div>

      {/* 大图灯箱 */}
      {lb.viewing ? <Lightbox src={lb.viewing} onClose={lb.close} /> : null}
    </>
  );
}
