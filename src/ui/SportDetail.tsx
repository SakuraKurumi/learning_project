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
import { Button, Icon, Notice, Spinner } from "./kit";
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

  /** 点了「删除」、正在等确认 */
  const [askRemove, setAskRemove] = useState(false);
  /** 正在删除：这段时间里「编辑」「删除」先不能点 */
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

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

  /** 删除确认框占的那层历史是异步退掉的：等它退掉再往回走，不然会一次退两页（删除请求回来时它一般早就退完了，这里只是保险）。 */
  function backAfterConfirm() {
    const step = () => back();
    if (!history.state?.confirm) {
      step();
      return;
    }
    let timer: number | undefined;
    const onPop = () => {
      window.clearTimeout(timer);
      step();
    };
    // 万一那层一直没退（个别环境），也不能停在已经删掉的那一条上
    timer = window.setTimeout(() => {
      window.removeEventListener("popstate", onPop);
      step();
    }, 600);
    window.addEventListener("popstate", onPop, { once: true });
  }

  /** 删除成功：回到来的那一页。那一页的缓存已经就地改好（运动页、动态页、群友页），不用再查。 */
  async function doRemove(c: SportCheckinDetail) {
    setAskRemove(false);
    setBusy(true);
    setActionError(null);
    try {
      await deleteSportCheckin(c.id);
      window.dispatchEvent(
        new CustomEvent(SPORT_CHECKIN_REMOVED, { detail: { id: c.id, checkin: c } }),
      );
      backAfterConfirm();
    } catch (err) {
      setActionError(
        err instanceof TypeError
          ? "网络连接不上，没有删掉。请检查网络后再试。"
          : err instanceof Error
            ? err.message
            : String(err),
      );
    } finally {
      setBusy(false);
    }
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
      <Button
        variant="secondary"
        icon="edit"
        disabled={busy}
        onClick={() => openSportCheckinEdit(c)}
      >
        编辑
      </Button>
      <Button variant="secondary" icon="trash" disabled={busy} onClick={() => setAskRemove(true)}>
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
      {c.photo || c.note ? (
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
          {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
        </section>
      ) : actions ? (
        <div className="flex flex-wrap gap-2">{actions}</div>
      ) : null}
      {actionError ? (
        <div className="mt-3">
          <Notice tone="error">{actionError}</Notice>
        </div>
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

      {/* 大图灯箱 */}
      {lb.viewing ? <Lightbox src={lb.viewing} onClose={lb.close} /> : null}

      {askRemove ? (
        <ConfirmDialog
          title="删除这条打卡？"
          message={`确定删除「${s.name}」这条打卡？删除后无法恢复。`}
          onConfirm={() => void doRemove(c)}
          onClose={() => setAskRemove(false)}
        />
      ) : null}
    </>
  );
}
