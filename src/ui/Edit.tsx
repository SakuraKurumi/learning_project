/** Change a saved meal by hand, or ask the AI to correct it. */
import { useEffect, useState } from "react";
import { analyzeMeal } from "../ai/meal";
import { NOT_STORED } from "../data/db";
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

  if (!entry || !draft) {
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

  const photoCount = (photos.photo ? 1 : 0) + photos.photos.length;

  async function fix(correction: string) {
    if (!settings || !draft) return;
    setBusy("fix");
    setError(null);
    try {
      const a = await analyzeMeal({ settings }, { previous: toAnswer(draft), correction });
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
          onClick={() => {
            if (!window.confirm("确定删除这条饮食记录？删除后无法恢复。")) return;
            void removeEntry(entry.id).then(() =>
              go({ name: "day", date: entry.date }, { replace: true }),
            );
          }}
        >
          删除
        </Button>
      </PageTitle>
      {photoCount ? (
        <section className="card grid gap-2">
          <h2 className="text-sm font-semibold">
            照片（{photoCount} 张{photos.photo ? "，第一张为主图" : ""}）
          </h2>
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
          <p className="text-[11px] text-stone-400">点照片上的 × 可删除；保存后生效。</p>
        </section>
      ) : null}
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
