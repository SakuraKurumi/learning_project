/** 群友页：互相查看公开的饮食记录、互相评价、接收评价提醒。 */
import { useEffect, useMemo, useState } from "react";
import * as tcb from "../cloud/tcb";
import { addDays, dayKey, relativeDay } from "../data/dates";
import { MEAL_TYPES } from "../data/model";
import { entryTotals } from "../data/stats";
import { Button, Icon, MacroLine, Notice, Spinner } from "./kit";
import { href } from "./router";
import { useApp } from "./state";

const MEAL_LABELS = { breakfast: "早餐", lunch: "午餐", dinner: "晚餐", snack: "加餐/零食" };

/** 收到的评价被查看后派发，顶栏红点据此熄灭。 */
const FEEDBACK_SEEN = "diary-feedback-seen";

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function Avatar({ src, name }: { src: string | null; name: string }) {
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
      <div className="card mt-2 grid gap-2 text-center">
        <p className="font-medium">登录后才能看群友的记录</p>
        <p className="text-sm text-stone-500 dark:text-stone-400">
          互相监督才有意思。去「设置」登录账号后再来看看大家吃了什么。
        </p>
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

/** 公开了饮食记录的群友卡片列表。 */
function PeerList() {
  const [peers, setPeers] = useState<tcb.PublicPeer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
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

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!peers)
    return (
      <div className="grid place-items-center py-16 text-stone-400">
        <Spinner className="size-6" />
      </div>
    );
  if (peers.length === 0)
    return (
      <div className="card text-center text-sm text-stone-500 dark:text-stone-400">
        还没有人公开记录。想被监督的话，去「个人资料」里打开「公开我的饮食记录」。
      </div>
    );

  const today = dayKey();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {peers.map((p) => (
        <a
          key={p.uid}
          href={href({ name: "peers", uid: p.uid, date: today })}
          className="card flex items-center gap-3 p-4 transition hover:border-brand-400"
        >
          <Avatar src={p.avatar} name={p.nickname} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{p.nickname || "群友"}</div>
            <div className="text-xs text-stone-500 dark:text-stone-400">
              最近记录 {fmtTime(p.updatedAt)}
            </div>
          </div>
          <Icon name="right" className="size-4 shrink-0 text-stone-400" />
        </a>
      ))}
    </div>
  );
}

/** 收到的评价：列出别人对我记录的评价，打开即标记已读。 */
function FeedbackList() {
  const { cloud } = useApp();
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
        还没有人评价你的记录。公开记录并坚持打卡，群友会来给你加油的。
      </div>
    );
  return (
    <div className="card grid gap-3 p-4">
      {items.map((c) => (
        <div key={c.id} className="flex items-start gap-3 border-b border-stone-100 pb-3 last:border-0 last:pb-0 dark:border-stone-800">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-stone-100 text-sm font-bold text-stone-600 dark:bg-stone-800 dark:text-stone-300">
            {(c.authorName || "友").trim().slice(0, 1)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm">
              <span className="font-semibold">{c.authorName || "群友"}</span>
              <span className="text-stone-500 dark:text-stone-400">
                {" "}评价了 {relativeDay(c.dateKey, dayKey())} 的记录
              </span>
            </div>
            <p className="mt-0.5 text-sm text-stone-700 dark:text-stone-200">{c.body}</p>
            <div className="mt-1 flex items-center gap-3 text-xs text-stone-400">
              <span>{fmtTime(c.createdAt)}</span>
              <a className="underline" href={href({ name: "day", date: c.dateKey })}>
                去看那天的记录
              </a>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** 某位群友某天的记录（只读）+ 评价区。 */
function PeerDiary({ peerUid, date }: { peerUid: string; date: string }) {
  const [info, setInfo] = useState<tcb.PublicDay | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const today = dayKey();

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    tcb
      .fetchPublicDay(peerUid, date)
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
  }, [peerUid, date]);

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
        <Avatar src={info?.avatar ?? null} name={name} />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold tracking-tight">{name}的记录</h1>
        </div>
      </div>

      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-0.5">
          <a
            className="rounded-lg p-1.5 hover:bg-stone-200 dark:hover:bg-stone-800"
            href={href({ name: "peers", uid: peerUid, date: addDays(date, -1) })}
            aria-label="前一天"
          >
            <Icon name="left" />
          </a>
          <span className="min-w-20 text-center text-sm font-semibold">
            {relativeDay(date, today)}
          </span>
          <a
            className={`rounded-lg p-1.5 hover:bg-stone-200 dark:hover:bg-stone-800 ${date >= today ? "pointer-events-none opacity-30" : ""}`}
            href={href({ name: "peers", uid: peerUid, date: addDays(date, 1) })}
            aria-label="后一天"
            aria-disabled={date >= today}
          >
            <Icon name="right" />
          </a>
        </div>
        {date !== today ? (
          <a className="chip" href={href({ name: "peers", uid: peerUid, date: today })}>
            回到今天
          </a>
        ) : null}
      </div>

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
              {info.entries.length > 0 ? "这一天的饮食" : "这一天没有饮食记录"}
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
                          {typeof e.photo === "string" ? (
                            <img
                              src={e.photo}
                              alt=""
                              className="size-12 shrink-0 rounded-lg object-cover"
                            />
                          ) : null}
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{e.title}</div>
                            <div className="truncate text-xs text-stone-500 dark:text-stone-400">
                              {e.items.map((i) => i.name).join(", ")}
                            </div>
                            <MacroLine n={t} />
                          </div>
                          <div className="num shrink-0 text-right font-semibold">
                            {Math.round(t.kcal)}
                            <span className="ml-0.5 text-xs font-normal text-stone-500">千卡</span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </section>

          <Comments targetUid={peerUid} dateKey={date} />
        </>
      )}
    </>
  );
}

/** 某人某天记录的评价列表 + 输入框。 */
function Comments({ targetUid, dateKey }: { targetUid: string; dateKey: string }) {
  const { cloud } = useApp();
  const [items, setItems] = useState<tcb.PublicComment[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    tcb
      .fetchComments(targetUid, dateKey)
      .then((list) => alive && setItems(list))
      .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, [targetUid, dateKey]);

  async function send() {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      let authorName = cloud.user?.username ?? "";
      try {
        const me = await tcb.fetchMe();
        if (me?.nickname) authorName = me.nickname;
      } catch {
        // 拉不到昵称就用用户名
      }
      await tcb.addComment(targetUid, dateKey, body, authorName);
      setText("");
      setItems(await tcb.fetchComments(targetUid, dateKey));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card mt-4 grid gap-3 p-4">
      <h2 className="font-semibold">评价（{items?.length ?? 0}）</h2>
      {items && items.length > 0 ? (
        <ul className="grid gap-2.5">
          {items.map((c) => (
            <li key={c.id} className="text-sm">
              <span className="font-semibold">{c.authorName || "群友"}</span>
              <span className="ml-2 text-xs text-stone-400">{fmtTime(c.createdAt)}</span>
              <p className="mt-0.5 text-stone-700 dark:text-stone-200">{c.body}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-stone-500 dark:text-stone-400">
          还没有评价。夸夸TA今天吃得不赖，或者提醒一句少吃点零食。
        </p>
      )}
      <div className="grid gap-2">
        <textarea
          className="input min-h-16 resize-none"
          placeholder="写一句评价，会提醒对方来看"
          value={text}
          maxLength={200}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-stone-400">对方会收到提醒</span>
          <Button busy={busy} disabled={!text.trim()} icon="send" onClick={() => void send()}>
            发送
          </Button>
        </div>
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
    </section>
  );
}
