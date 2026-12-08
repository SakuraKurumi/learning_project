/**
 * 照片仓库（photos 公开桶，2026-12-08 建）：拍到的照片传到云存储，条目里只存链接。
 * 链接 = {网关}/v1/storages/object/photos/<uid>/<名字>.jpg，公开桶看图不用登录；
 * 上传/删除走本人登录态，数据库策略只允许动自己 <uid>/ 目录下的文件。
 */
import { photoDataUrl } from "../data/db";
import { fromBase64 } from "../data/sync";
import type { Entry } from "../data/model";
import { authedFetch, GATEWAY } from "./tcb";

const BUCKET = "photos";

/** 存储里这张照片的公开链接（<img> 直接用，不用登录）。 */
export function photoUrl(path: string): string {
  return `${GATEWAY}/v1/storages/object/${BUCKET}/${path}`;
}

/**
 * 上传一张照片，返回公开链接。同名覆盖（x-upsert），重复保存不留垃圾文件。
 * 失败抛错，调用方决定兜底（先存数据链接，之后迁移再搬）。
 */
export async function uploadPhoto(uid: string, name: string, blob: Blob): Promise<string> {
  const path = `${uid}/${name}`;
  const res = await authedFetch(`/v1/storages/object/${BUCKET}/${path}`, {
    method: "POST",
    // 类型必须带上：存储按它记录对象的类型，返回时也按它给——
    // 不带的话按「未知二进制」返回，手机浏览器拒绝显示（2026-12-08 修的线上问题）
    headers: { "Content-Type": blob.type || "image/jpeg", "x-upsert": "true" },
    body: blob,
  });
  if (!res.ok) throw new Error(`照片上传失败（HTTP ${res.status}）`);
  return photoUrl(path);
}

/**
 * 存一张照片的最终值：登录就传仓库拿链接（1280px 原图）；
 * 没登录（离线模式）或传失败（断网）退回 1280px 数据链接先存本机——
 * 之后登录了会自动迁移进仓库。传入的若是已有的链接（编辑时没动过这张照片），原样返回。
 */
export async function storedPhoto(
  uid: string | undefined,
  entryId: string,
  index: number,
  photo: { file: Blob; thumbnail: Blob } | string,
): Promise<string> {
  if (typeof photo === "string") return photo;
  if (uid) {
    try {
      return await uploadPhoto(uid, `${entryId}-${index}`, photo.file);
    } catch {
      // 掉到下面的数据链接兜底
    }
  }
  return photoDataUrl(photo.file);
}

/**
 * 运动照片（数据链接）也存仓库：登录就传，断网/未登录保持数据链接（之后迁移再搬）。
 * 已是链接（http/https）的原样返回——编辑时没动过的老照片不会重传。
 */
export async function ensureWarehouseLink(
  uid: string | undefined,
  name: string,
  photo: string,
): Promise<string> {
  if (!uid || !photo.startsWith("data:")) return photo;
  try {
    return await uploadPhoto(uid, name, await photoBytes(photo));
  } catch {
    return photo;
  }
}

/** 从仓库删一张（按公开链接反解析路径）；失败不抛（清不掉就留着，不影响使用）。 */
export async function deleteWarehousePhoto(url: string): Promise<void> {
  const m = url.match(/\/v1\/storages\/object\/photos\/(.+)$/);
  if (!m) return;
  try {
    await authedFetch(`/v1/storages/object/photos/${m[1]}`, { method: "DELETE" });
  } catch {
    // 清不掉就留着，不影响使用
  }
}

let migrating = false;

/** 照片变字节：数据链接本地解码，仓库链接拉回来，本地图原样。 */
export async function photoBytes(photo: Blob | string | { file: Blob }): Promise<Blob> {
  if (typeof photo !== "string") {
    // 新选的照片：直接用 1280px 原图
    return "file" in photo ? photo.file : (photo as unknown as Blob);
  }
  if (photo.startsWith("data:")) {
    const m = /^data:([^;,]*);base64,(.*)$/s.exec(photo);
    if (m) return new Blob([fromBase64(m[2] ?? "")], { type: m[1] || "image/jpeg" });
  }
  return await (await fetch(photo)).blob();
}

/** 单张老照片 → 仓库链接；传不动（断网）返回 undefined，下次再搬。 */
async function migrateOne(
  uid: string,
  entryId: string,
  index: number,
  photo: Blob | string,
): Promise<string | undefined> {
  // 已是仓库链接（http/https）就不用搬
  if (typeof photo === "string" && !photo.startsWith("data:")) return photo;
  try {
    return await uploadPhoto(uid, `${entryId}-${index}`, await photoBytes(photo));
  } catch {
    return undefined;
  }
}

/**
 * 把老照片（本地图 / 数据链接）搬进仓库：登录后后台跑一遍，搬完为止。
 * 一张一次上传；断网传不动的下次开机再试。
 */
export async function migrateEntryPhotos(
  uid: string,
  list: () => Promise<Entry[]>,
  save: (entry: Entry) => Promise<void>,
): Promise<void> {
  if (migrating) return;
  // 自己重新读一遍本机库：调用时机可能在刚合并完、状态还没进列表的时候
  const entries = await list();
  const pending = entries.filter((e) =>
    [e.photo, ...(e.photos ?? [])].some(
      (p) => p !== undefined && (typeof p !== "string" || p.startsWith("data:")),
    ),
  );
  if (pending.length === 0) return;
  migrating = true;
  try {
    for (const e of pending) {
      const photo = e.photo ? await migrateOne(uid, e.id, 0, e.photo) : undefined;
      const photos = await Promise.all(
        (e.photos ?? []).map((p, i) => migrateOne(uid, e.id, i + 1, p)),
      );
      const keptPhotos = photos.filter((p): p is string => p !== undefined);
      // 有任何一张搬成了才写回；一张都没成的下次再试
      const improved =
        (photo !== undefined && photo !== e.photo) || keptPhotos.length !== (e.photos ?? []).length;
      if (!improved) continue;
      await save({
        ...e,
        ...(photo ? { photo } : {}),
        ...(keptPhotos.length ? { photos: keptPhotos } : {}),
      });
    }
  } finally {
    migrating = false;
  }
}
