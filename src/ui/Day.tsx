/** One day: the calorie ring, macros, and the meals logged. */
import { useEffect, useMemo, useState } from "react";
import { dayKey } from "../data/dates";
import { type Entry, MEAL_TYPES } from "../data/model";
import { dayTotals, entryTotals } from "../data/stats";
import { getStoredAvatar, onAvatarChange } from "../cloud/avatar";
import * as tcb from "../cloud/tcb";
import { ConfirmDialog } from "./Confirm";
import { DateNav } from "./DateNav";
import { Button, Icon, MacroBars, MacroLine, Ring } from "./kit";
import { ProfileModal } from "./ProfileModal";
import { openSportCheckin } from "./SportSheet";
import { useLogStore } from "./Log";
import { go, href } from "./router";
import { useApp } from "./state";

const MEAL_LABELS = { breakfast: "早餐", lunch: "午餐", dinner: "晚餐", snack: "加餐/零食" };

function Thumb({ photo, extra }: { photo: Blob | string; extra?: number | undefined }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    // 仓库/数据链接直接用；老数据的本地图（Blob）转临时链接并回收
    if (typeof photo === "string") {
      setUrl(photo);
      return;
    }
    const u = URL.createObjectURL(photo);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [photo]);
  return url ? (
    <div className="relative shrink-0">
      <img src={url} alt="" className="size-12 rounded-lg object-cover" />
      {extra ? (
        <span className="absolute -bottom-1 -right-1 rounded-full bg-stone-900/75 px-1.5 text-[10px] leading-4 text-white">
          +{extra}
        </span>
      ) : null}
    </div>
  ) : null;
}

function MealRow({ entry, onDelete }: { entry: Entry; onDelete: () => void }) {
  const t = entryTotals(entry);
  return (
    <li className="flex items-center gap-3 py-3">
      {entry.photo ? <Thumb photo={entry.photo} extra={entry.photos?.length} /> : null}
      <a
        href={href({ name: "edit", id: entry.id })}
        className="min-w-0 flex-1 rounded-lg focus-visible:outline-2 focus-visible:outline-brand-500"
      >
        <div className="truncate font-medium">{entry.title}</div>
        <div className="truncate text-xs text-stone-500 dark:text-stone-400">
          {entry.items.map((i) => i.name).join(", ")}
        </div>
        <MacroLine n={t} />
      </a>
      <div className="num shrink-0 text-right font-semibold">
        {Math.round(t.kcal)}
        <span className="ml-0.5 text-xs font-normal text-stone-500">千卡</span>
      </div>
      <button
        type="button"
        onClick={onDelete}
        className="rounded-lg p-2 text-stone-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
        aria-label={`删除 ${entry.title}`}
      >
        <Icon name="trash" className="size-4" />
      </button>
    </li>
  );
}

/** 问候昵称的小缓存：资料保存后最多 5 分钟刷新，不必每次进页面都问云端。 */
let welcomeNameCache: { name: string; at: number } | null = null;

export function Day({ date }: { date?: string | undefined }) {
  const { entries, goals, removeEntry } = useApp();
  const log = useLogStore();
  const today = dayKey();
  const day = date ?? today;
  const mine = useMemo(() => entries.filter((e) => e.date === day), [entries, day]);
  // 日历上饮食的红点：有饮食记录的每一天
  const dietMarks = useMemo(() => new Set(entries.map((e) => e.date)), [entries]);
  const totals = useMemo(() => dayTotals(entries, day), [entries, day]);
  const { cloud } = useApp();
  // 手机端欢迎区：头像 + 按昵称/用户名的问候
  const [welcomeAvatar, setWelcomeAvatar] = useState(() => getStoredAvatar());
  const [welcomeName, setWelcomeName] = useState("");
  const displayName = welcomeName || cloud.user?.username || "";
  useEffect(() => {
    const off = onAvatarChange(() => setWelcomeAvatar(getStoredAvatar()));
    if (!cloud.user) return off; // 未登录/离线：问候不带名字，也不发请求
    if (welcomeNameCache && Date.now() - welcomeNameCache.at < 5 * 60_000) {
      setWelcomeName(welcomeNameCache.name);
      return off;
    }
    tcb
      .fetchMe()
      .then((info) => {
        welcomeNameCache = { name: info?.nickname || "", at: Date.now() };
        setWelcomeName(info?.nickname || "");
      })
      .catch(() => {});
    return off;
  }, []);
  const estimating = !!log.busy && log.busy !== "保存中…";
  const [profileOpen, setProfileOpen] = useState(false);
  /** 点了垃圾桶、正在等确认的那一条 */
  const [askRemove, setAskRemove] = useState<Entry | null>(null);

  return (
    <>
      {/* 手机端欢迎区：头像 + 问候（点头像编辑个人资料；未登录仅问候） */}
      <div className="mb-4 flex flex-col items-center gap-2 sm:hidden">
        {cloud.user ? (
          <>
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              title="点击编辑个人资料"
              className="relative rounded-full transition hover:opacity-90"
            >
              {welcomeAvatar ? (
                <img src={welcomeAvatar} alt="" className="size-14 rounded-full object-cover" />
              ) : (
                <span className="grid size-14 place-items-center rounded-full bg-brand-600 text-xl font-bold text-white">
                  {displayName.slice(0, 1)}
                </span>
              )}
            </button>
            <p className="text-sm text-stone-500 dark:text-stone-400">
              {displayName}，今天也要好好吃饭呀
            </p>
          </>
        ) : (
          <p className="text-sm text-stone-500 dark:text-stone-400">今天也要好好吃饭呀</p>
        )}
      </div>

      {/* 紧凑日期切换行：箭头 + 回到今天 + 日历选择 */}
      <DateNav
        date={day}
        today={today}
        dietMarks={dietMarks}
        hrefFor={(d) => href({ name: "day", date: d })}
      />

      <section className="card flex flex-col items-center gap-6 sm:flex-row sm:gap-8">
        <Ring value={totals.kcal} goal={goals.kcal} />
        <div className="w-full flex-1">
          <MacroBars totals={totals} goals={goals} />
          {/* 记一餐 + 运动打卡并排，各占一半；运动打卡要登录，未来日期两个都不显示 */}
          {day <= today ? (
            <div className="mt-5 flex gap-3">
              <Button
                className="flex-1"
                variant="accent-outline"
                icon="plus"
                onClick={() => go({ name: "log", ...(day !== today ? { date: day } : {}) })}
              >
                记一餐
              </Button>
              {cloud.user ? (
                <Button
                  className="flex-1"
                  variant="accent-outline"
                  icon="run"
                  onClick={() => openSportCheckin(day)}
                >
                  运动打卡
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {estimating || (!log.busy && log.draft) ? (
        <div className="card mt-4 flex items-center justify-between gap-3 py-2 pl-4 pr-2 text-sm">
          <span className="text-stone-600 dark:text-stone-300">
            {estimating ? "正在后台估算饮食…" : "有一份估算结果待确认。"}
          </span>
          <Button variant="ghost" onClick={() => go({ name: "log" })}>
            {estimating ? "去查看" : "去确认"}
          </Button>
        </div>
      ) : null}

      <section className="mt-6 flex flex-col gap-4">
        {mine.length === 0 ? (
          <div className="card text-center text-sm text-stone-500 dark:text-stone-400">
            <p className="font-medium text-stone-700 dark:text-stone-200">
              {day > today
                ? "这天还没到，到时候再来记录吧。"
                : day === today
                  ? "今天还没有饮食记录。"
                  : "这一天没有饮食记录。"}
            </p>
          </div>
        ) : (
          MEAL_TYPES.map((type) => {
            const list = mine.filter((e) => e.mealType === type);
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
                  {list.map((e) => (
                    <MealRow key={e.id} entry={e} onDelete={() => setAskRemove(e)} />
                  ))}
                </ul>
              </div>
            );
          })
        )}
      </section>
      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
      {askRemove ? (
        <ConfirmDialog
          title="删除这条饮食记录？"
          message="删除后无法恢复。"
          subject={askRemove.title}
          onConfirm={() => removeEntry(askRemove.id)}
          onClose={() => setAskRemove(null)}
        />
      ) : null}
    </>
  );
}
