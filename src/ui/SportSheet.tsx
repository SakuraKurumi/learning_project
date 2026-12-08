/**
 * 运动打卡面板：从今天页或运动页的「运动打卡」按钮打开。手机上从底部弹出，宽屏上居中。
 * 关闭面板不保存任何内容；打卡失败（没网等）面板不关，已经填的内容都在。
 * 同一块面板也是「编辑」：从自己的打卡详情页打开时预填原来的内容，能改项目、备注、照片。
 */
import { useEffect, useRef, useState } from "react";
import { dayKey } from "../data/dates";
import {
  addSportCheckin,
  type SportCheckin,
  type SportCheckinDetail,
  type SportCheckinPatch,
  prepareSportPhoto,
  updateSportCheckin,
} from "../cloud/sport";
import { Button, Icon, Notice } from "./kit";
import { SPORTS, sportOf } from "./sports";
import { useApp } from "./state";

const OPEN_EVENT = "open-sport-checkin";

/** 打卡成功后派发，detail.checkin 是写入的那一条：运动页据此就地更新，不用再查。 */
export const SPORT_CHECKIN_ADDED = "sport-checkin-added";

/** 删除成功后派发，detail.id 是删掉的那一条（detail.checkin 是它的内容）：动态页据此把它从缓存里拿掉。 */
export const SPORT_CHECKIN_REMOVED = "sport-checkin-removed";

/** 改完一条打卡后派发，detail.checkin 是改完的、detail.before 是改之前的：各页面的缓存据此就地换内容，不用再查。 */
export const SPORT_CHECKIN_UPDATED = "sport-checkin-updated";

/** 打开打卡面板，把卡记到 dateKey 这一天（今天，或补记的某一天）。 */
export function openSportCheckin(dateKey: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { dateKey } }));
}

/** 打开面板改自己的一条打卡。 */
export function openSportCheckinEdit(checkin: SportCheckinDetail): void {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { editing: checkin } }));
}

/** 开着的面板是哪一种：记到某一天的新打卡，还是在改某一条。 */
type SheetTarget = { dateKey: string; editing: SportCheckinDetail | null };

/**
 * 挂在应用最外层：任何时候调 openSportCheckin() / openSportCheckinEdit() 都能把面板弹出来。
 * 「已打卡」「已保存修改」的提示也挂在这里：面板盖着页面，提示要浮在最上面。
 */
export function SportSheetHost() {
  const { cloud } = useApp();
  const [target, setTarget] = useState<SheetTarget | null>(null);
  /** 刚打卡／刚保存修改时的一句话；2.8 秒后收掉 */
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const flash = (text: string) => {
      window.clearTimeout(toastTimer.current);
      setToast(text);
      toastTimer.current = window.setTimeout(() => setToast(null), 2800);
    };
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<{ dateKey?: string; editing?: SportCheckinDetail }>).detail;
      if (d?.editing) setTarget({ dateKey: d.editing.dateKey, editing: d.editing });
      else if (d?.dateKey) setTarget({ dateKey: d.dateKey, editing: null });
    };
    const onAdded = (e: Event) => {
      const c = (e as CustomEvent<{ checkin?: SportCheckin }>).detail?.checkin;
      if (c) flash(`已打卡：${sportOf(c.sport).name}`);
    };
    const onUpdated = () => flash("已保存修改");
    window.addEventListener(OPEN_EVENT, onOpen);
    window.addEventListener(SPORT_CHECKIN_ADDED, onAdded);
    window.addEventListener(SPORT_CHECKIN_UPDATED, onUpdated);
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpen);
      window.removeEventListener(SPORT_CHECKIN_ADDED, onAdded);
      window.removeEventListener(SPORT_CHECKIN_UPDATED, onUpdated);
      window.clearTimeout(toastTimer.current);
    };
  }, []);

  return (
    <>
      {/* 没登录就没有运动打卡；退出登录时还开着的面板一并收掉 */}
      {cloud.user && target ? (
        // 每次打开都是新的一张面板（key 不同）：里面填的内容不会带到下一次
        <SportCheckinSheet
          key={target.editing?.id ?? target.dateKey}
          dateKey={target.dateKey}
          editing={target.editing}
          onClose={() => setTarget(null)}
        />
      ) : null}
      {toast ? (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex justify-center px-4 sm:bottom-8"
          role="status"
        >
          <div className="rounded-full bg-stone-900/90 px-4 py-2 text-sm font-medium text-white shadow-lg dark:bg-stone-100 dark:text-stone-900">
            {toast}
          </div>
        </div>
      ) : null}
    </>
  );
}

function fmtDate(dateKey: string): string {
  const d = new Date(`${dateKey}T12:00:00`);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function SportCheckinSheet({
  dateKey,
  editing,
  onClose,
}: {
  dateKey: string;
  /** 在改哪一条；null = 新打卡 */
  editing: SportCheckinDetail | null;
  onClose: () => void;
}) {
  // 改的时候先填上原来的内容
  const [sport, setSport] = useState<string | null>(editing?.sport ?? null);
  const [note, setNote] = useState(editing?.note ?? "");
  const [photo, setPhoto] = useState<{ photo: string; thumb: string } | null>(
    editing?.photo && editing.thumb ? { photo: editing.photo, thumb: editing.thumb } : null,
  );
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** 经 ref 调用：关闭函数每次渲染都是新的，效果里用最新的那一个 */
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  /** 在过去的日子打卡 = 补记到那一天。 */
  const backfilled = dateKey !== dayKey();

  // 打开后：焦点进面板、后面的页面不跟着滚、电脑上按 Esc 关闭
  useEffect(() => {
    panel.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReading(true);
    try {
      setPhoto(await prepareSportPhoto(file));
    } catch {
      setError("图片读取失败，请换一张试试。");
    } finally {
      setReading(false);
    }
  }

  async function submit() {
    if (!sport || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        // 只传改了的字段：没换照片就不用把大图再传一遍；什么都没改就直接关，不发请求
        const patch: SportCheckinPatch = {};
        if (sport !== editing.sport) patch.sport = sport;
        if (note.trim() !== editing.note) patch.note = note.trim();
        if ((photo?.photo ?? null) !== editing.photo) {
          patch.thumb = photo?.thumb ?? null;
          patch.photo = photo?.photo ?? null;
        }
        if (Object.keys(patch).length > 0) {
          const checkin = await updateSportCheckin(editing.id, patch);
          window.dispatchEvent(
            new CustomEvent(SPORT_CHECKIN_UPDATED, { detail: { checkin, before: editing } }),
          );
        }
      } else {
        const checkin = await addSportCheckin({
          sport,
          note: note.trim(),
          dateKey,
          thumb: photo?.thumb ?? null,
          photo: photo?.photo ?? null,
        });
        window.dispatchEvent(new CustomEvent(SPORT_CHECKIN_ADDED, { detail: { checkin } }));
      }
      onClose();
    } catch (err) {
      // 断网时 fetch 抛的是 TypeError，这里说成人话。面板不关，填过的内容都还在
      setError(
        err instanceof TypeError
          ? "网络连接不上，这次没有保存。请检查网络后再点一次。"
          : err instanceof Error
            ? err.message
            : String(err),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={editing ? "编辑打卡" : "运动打卡"}
    >
      <button
        type="button"
        aria-label="关闭"
        className="backdrop-in absolute inset-0 cursor-default bg-stone-950/50"
        onClick={onClose}
      />
      <div
        ref={panel}
        tabIndex={-1}
        className="sheet-in relative max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-xl outline-none sm:rounded-3xl sm:pb-4 dark:bg-stone-900"
      >
        {/* 手机上的抓手条 */}
        <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-stone-200 sm:hidden dark:bg-stone-700" />
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">
            {editing ? "编辑打卡" : "运动打卡"} · {backfilled ? "补记 " : ""}
            {fmtDate(dateKey)}
          </h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="rounded-lg p-2 text-stone-500 transition hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            <Icon name="close" className="size-4" />
          </button>
        </div>

        {/* 运动：10 项里单选。前 6 个一行 3 个，后 4 个一行 4 个 */}
        <div className="grid grid-cols-12 gap-2">
          {SPORTS.map((s, i) => {
            const selected = s.code === sport;
            return (
              <button
                key={s.code}
                type="button"
                aria-pressed={selected}
                onClick={() => setSport(s.code)}
                className={`flex items-center justify-center gap-1.5 rounded-full border py-2 text-sm transition ${
                  i < 6 ? "col-span-4" : "col-span-3"
                } ${
                  selected
                    ? "border-brand-600 bg-brand-50 font-semibold text-brand-800 dark:border-brand-400 dark:bg-brand-900/40 dark:text-brand-200"
                    : "border-stone-300 text-stone-700 hover:border-brand-500 dark:border-stone-700 dark:text-stone-200 dark:hover:border-brand-400"
                }`}
              >
                <Icon name={s.icon} className="size-4 shrink-0" />
                <span className="whitespace-nowrap">{s.name}</span>
              </button>
            );
          })}
        </div>

        <div className="relative mt-3">
          <textarea
            className="input min-h-16 w-full resize-none py-2 pr-14"
            rows={2}
            maxLength={200}
            placeholder="备注（可选）"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <span className="num pointer-events-none absolute bottom-2 right-3 text-xs text-stone-400">
            {note.length}/200
          </span>
        </div>

        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {photo ? (
          <div className="relative mt-3 w-fit">
            <img src={photo.thumb} alt="已选的照片" className="h-20 rounded-xl object-cover" />
            <button
              type="button"
              aria-label="移除照片"
              className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-stone-900/80 text-white"
              onClick={() => setPhoto(null)}
            >
              <Icon name="close" className="size-3.5" />
            </button>
          </div>
        ) : (
          <Button
            variant="secondary"
            icon="camera"
            busy={reading}
            className="mt-3 w-full"
            onClick={() => fileInput.current?.click()}
          >
            拍照或选相册，一张
          </Button>
        )}

        {error ? (
          <div className="mt-3">
            <Notice tone="error">{error}</Notice>
          </div>
        ) : null}

        {/* 没选运动时是灰的 */}
        <Button
          className="mt-3 w-full"
          disabled={!sport || reading}
          busy={busy}
          onClick={() => void submit()}
        >
          {editing ? "保存修改" : "完成打卡"}
        </Button>
      </div>
    </div>
  );
}
