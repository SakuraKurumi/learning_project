/** Change a saved meal by hand, or ask the AI to correct it. */
import { useEffect, useRef, useState } from "react";
import { preparePhoto } from "../ai/image";
import { NOT_STORED } from "../data/db";
import { ConfirmDialog } from "./Confirm";
import { Button, Notice, PageTitle } from "./kit";
import { toAnswer } from "./Log";
import { type Draft, MealEditor } from "./MealEditor";
import { go } from "./router";
import { useApp } from "./state";

/** 编辑页的照片格：Blob → 临时 URL，组件卸载或照片被删时回收。 */
function PhotoCell({ photo, onRemove }: { photo: Blob; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(photo);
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
  const { entries, settings, saveEntry, removeEntry } = useApp();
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
  const [photos, setPhotos] = useState<{ photo?: Blob | undefined; photos: Blob[] }>(() =>
    entry ? { photo: entry.photo, photos: entry.photos ?? [] } : { photos: [] },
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
      const all = [cur.photo, ...cur.photos].filter((p): p is Blob => p !== undefined);
      const kept = all.filter((_, i) => i !== index);
      return { photo: kept[0], photos: kept.slice(1) };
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
          ? { ...cur, photos: [...cur.photos, p.thumbnail] }
          : { photo: p.thumbnail, photos: cur.photos };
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
          .filter((p): p is Blob => p !== undefined)
          .map(async (p) => ({
            data: new Uint8Array(await p.arrayBuffer()),
            mediaType: p.type || "image/jpeg",
          })),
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
        notes: a.notes,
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
                key={p.size + "-" + i}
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
          const { photo: _oldPhoto, photos: _oldPhotos, ...rest } = entry;
          void saveEntry({
            ...rest,
            title: d.title.trim(),
            mealType: d.mealType,
            date: d.date,
            items: d.items,
            ...(photos.photo ? { photo: photos.photo } : {}),
            ...(photos.photos.length ? { photos: photos.photos } : {}),
            ...(d.notes ? { notes: d.notes } : {}),
            ...(d.confidence ? { confidence: d.confidence } : {}),
          }).then(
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
