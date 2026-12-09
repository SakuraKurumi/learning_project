/** Change a saved meal by hand, or ask the AI to correct it. */
import { useEffect, useRef, useState } from "react";
import { preparePhoto } from "../ai/image";
import { photoBytes, storedPhoto } from "../cloud/photos";
import { NOT_STORED } from "../data/db";
import { ConfirmDialog } from "./Confirm";
import { Button, Notice, PageTitle } from "./kit";
import { toAnswer } from "./Log";
import { type Draft, MealEditor } from "./MealEditor";
import { go } from "./router";
import { useApp } from "./state";

/** 编辑中的照片：老数据的链接（没动过）或新选的本地图（含 1280px 原图，保存时上传）。 */
type DraftPhoto = { file: Blob; thumbnail: Blob } | string;

function PhotoCell({ photo, onRemove }: { photo: DraftPhoto; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    // 仓库/数据链接直接用；新选的本地图转临时链接并回收
    if (typeof photo === "string") {
      setUrl(photo);
      return;
    }
    const u = URL.createObjectURL(photo.thumbnail);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [photo]);
  return url ? (
    <div className="relative">
      <img src={url} alt="餐食照片" className="aspect-square w-full rounded-lg object-cover" />
      <button
        type="button"
        onClick={onRemove}
        className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-stone-900/80 text-xs text-white"
        aria-label="删除这张照片"
      >
        ×
      </button>
    </div>
  ) : null;
}

export function Edit({ id }: { id: string }) {
  const { entries, settings, saveEntry, removeEntry, cloud } = useApp();
  const entry = entries.find((e) => e.id === id);
  const [draft, setDraft] = useState<Draft | null>(
    entry
      ? {
          title: entry.title,
          mealType: entry.mealType,
          date: entry.date,
          items: entry.items,
          notes: entry.notes,
          confidence: entry.confidence,
        }
      : null,
  );
  const [photos, setPhotos] = useState<{ photo: DraftPhoto | undefined; photos: DraftPhoto[] }>(
    () => {
      if (!entry) return { photo: undefined, photos: [] };
      // 老数据的本地图（256px）也当「原图」用：编辑保存时顺手搬进仓库
      const one = (p: Blob | string): DraftPhoto =>
        typeof p === "string" ? p : { file: p, thumbnail: p };
      return {
        photo: entry.photo !== undefined ? one(entry.photo) : undefined,
        photos: entry.photos?.length ? entry.photos.map(one) : [],
      };
    },
  );
  const [busy, setBusy] = useState<"save" | "fix" | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * 点了「删除」、正在等确认。记下当时的名字和日期：删完的那一瞬间这条记录已经查不到了。
   */
  const [askRemove, setAskRemove] = useState<{ id: string; title: string; date: string } | null>(
    null,
  );
  /** 已经删掉、正要离开本页：这之间不显示「未找到该记录」 */
  const leaving = useRef(false);
  const addInput = useRef<HTMLInputElement>(null);

  if (!entry || !draft) {
    if (leaving.current) return null;
    return (
      <>
        <PageTitle title="未找到该记录" />
        <Button variant="secondary" onClick={() => go({ name: "day" })}>
          返回今天
        </Button>
      </>
    );
  }

  /** 删除第 index 张（0 = 主图）：删主图时第一张附加自动升为主图。 */
  function removePhoto(index: number) {
    setPhotos((cur) => {
      const all = [cur.photo, ...cur.photos].filter((p): p is DraftPhoto => p !== undefined);
      const kept = all.filter((_, i) => i !== index);
      return kept.length
        ? { photo: kept[0], photos: kept.slice(1) }
        : { photo: undefined, photos: [] };
    });
  }

  /** 补拍/添加一张：没主图先当主图，有则排进附加图；总数上限 9 张。 */
  async function addPhoto(file: File | undefined) {
    if (!file) return;
    try {
      const p = await preparePhoto(file);
      setPhotos((cur) => {
        if ((cur.photo ? 1 : 0) + cur.photos.length >= 9) {
          setError("照片已达上限（最多 9 张）。");
          return cur;
        }
        setError(null);
        return cur.photo
          ? { ...cur, photos: [...cur.photos, { file: p.file, thumbnail: p.thumbnail }] }
          : { photo: { file: p.file, thumbnail: p.thumbnail }, photos: cur.photos };
      });
    } catch {
      setError("无法读取该图片，请尝试 JPEG 或 PNG 格式。");
    }
  }

  const photoCount = (photos.photo ? 1 : 0) + photos.photos.length;

  async function fix(correction: string) {
    if (!settings || !draft) return;
    setBusy("fix");
    setError(null);
    try {
      // 修正时把这条记录的全部照片一起交给 AI，重算依据更完整
      const imgs = await Promise.all(
        [photos.photo, ...photos.photos]
          .filter((p): p is DraftPhoto => p !== undefined)
          .map(async (p) => {
            // 新选的照片有 1280px 原图；链接（数据链接本地解、仓库链接拉回来）也认
            const blob = await photoBytes(p);
            return {
              data: new Uint8Array(await blob.arrayBuffer()),
              mediaType: blob.type || "image/jpeg",
            };
          }),
      );
      const main = imgs[0];
      // AI 这一块按需加载（同 Log 页），进编辑页不下载
      const { analyzeMeal } = await import("../ai/meal");
      const a = await analyzeMeal(
        { settings },
        {
          previous: toAnswer(draft),
          correction,
          ...(main ? { image: main, ...(imgs.length > 1 ? { images: imgs.slice(1) } : {}) } : {}),
        },
      );
      setDraft({
        ...draft,
        title: a.title,
        mealType: a.mealType,
        items: a.items,
        confidence: a.confidence,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageTitle title="编辑饮食记录" subtitle={entry.input ? `“${entry.input}”` : undefined}>
        <Button
          variant="danger"
          icon="trash"
          onClick={() => setAskRemove({ id: entry.id, title: entry.title, date: entry.date })}
        >
          删除
        </Button>
      </PageTitle>
      {askRemove ? (
        <ConfirmDialog
          title="删除这条饮食记录？"
          message="删除后无法恢复。"
          subject={askRemove.title}
          onConfirm={async () => {
            leaving.current = true;
            try {
              await removeEntry(askRemove.id);
            } catch (err) {
              leaving.current = false;
              throw err;
            }
          }}
          // 删完把本页换成这一天的页面（确认面板会等它占的历史层退掉再跳）：返回时不会回到已经删掉的记录上
          onDone={() => go({ name: "day", date: askRemove.date }, { replace: true })}
          onClose={() => setAskRemove(null)}
        />
      ) : null}
      <section className="card grid gap-2">
        <h2 className="text-sm font-semibold">照片（{photoCount} 张）</h2>
        {photoCount ? (
          <div className="grid grid-cols-3 gap-2">
            {photos.photo ? (
              <PhotoCell photo={photos.photo} onRemove={() => removePhoto(0)} />
            ) : null}
            {photos.photos.map((p, i) => (
              <PhotoCell
                key={typeof p === "string" ? p : p.file.size + "-" + i}
                photo={p}
                onRemove={() => removePhoto(i + (photos.photo ? 1 : 0))}
              />
            ))}
          </div>
        ) : null}
        {photoCount < 9 ? (
          <button
            type="button"
            onClick={() => addInput.current?.click()}
            className="rounded-xl border-2 border-dashed border-stone-300 py-2 text-sm font-medium text-stone-500 transition hover:border-brand-500 hover:text-brand-700 dark:border-stone-700"
          >
            ＋ 添加照片（{photoCount}/9）
          </button>
        ) : null}
        <input
          ref={addInput}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void addPhoto(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <p className="text-[11px] text-stone-400">增删照片后需点「保存修改」才生效。</p>
      </section>
      <MealEditor
        draft={draft}
        onChange={setDraft}
        saveLabel="保存修改"
        saving={busy === "save"}
        correcting={busy === "fix"}
        onCorrect={settings ? (c) => void fix(c) : undefined}
        onCancel={() => history.back()}
        onSave={(d) => {
          setBusy("save");
          // 照片传照片仓库拿链接（断网/未登录退回数据链接，之后迁移再搬）
          const uid = cloud.user?.uid;
          const main = photos.photo
            ? storedPhoto(uid, entry.id, 0, photos.photo)
            : Promise.resolve(undefined);
          const extras = Promise.all(
            photos.photos.map((p, i) => storedPhoto(uid, entry.id, i + 1, p)),
          );
          void Promise.all([main, extras])
            .then(([main, extras]) => {
              const { photo: _oldPhoto, photos: _oldPhotos, ...rest } = entry;
              const updated = {
                ...rest,
                title: d.title.trim(),
                mealType: d.mealType,
                date: d.date,
                items: d.items,
                ...(main ? { photo: main } : {}),
                ...(extras.length ? { photos: extras } : {}),
                ...(d.confidence ? { confidence: d.confidence } : {}),
              };
              // 备注按编辑框的字：清空 = 真的删掉旧备注（显式删键，不让 rest 里的旧值回来）
              if (d.notes?.trim()) updated.notes = d.notes.trim();
              else delete updated.notes;
              return saveEntry(updated);
            })
            .then(
              () => go({ name: "day", date: d.date }, { replace: true }),
              () => {
                setBusy(null);
                setError(NOT_STORED);
              },
            );
        }}
      />
      {error ? (
        <div className="mt-4">
          <Notice tone="error">{error}</Notice>
        </div>
      ) : null}
    </>
  );
}
