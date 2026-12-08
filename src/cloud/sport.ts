/**
 * 运动打卡：单独一张表 sport_checkins（一次打卡一行），走 HTTP 网关，权限靠数据库的行级规则——
 * 能看到自己的和公开群友的，增、改、删只能是自己的。
 * 不进「每人一整包」的同步数据；列表只带缩略图，大图点开才取。
 * 不登录（离线模式）时全套走本机 IndexedDB 存储，界面不变，只是没有群友的动态。
 */
import { allSport, deleteSport, putSport } from "../data/db";
import type { LocalSport } from "../data/model";
import { addDays } from "../data/dates";
import { authedFetch, cloudUser, listPublicUsers, localModeEnabled } from "./tcb";

/** 离线模式运动记录的归属 uid。 */
const LOCAL_UID = "local";
/** 离线模式「我的记录」一页的条数（和云端 p_limit 一致）。 */
const LOCAL_PAGE = 20;

export interface SportCheckin {
  id: string;
  /** 项目代码，见 ui/sports.tsx */
  sport: string;
  note: string;
  /** 归属日期 YYYY-MM-DD：打卡时手机上的日期；补记时是补到的那一天 */
  dateKey: string;
  /** 打卡时刻（毫秒时间戳） */
  time: number;
  /** 缩略图（长边 200） */
  thumb: string | null;
  /** 附加照片（第 2~9 张）的仓库链接；老数据没有这一项 */
  photos?: string[];
  createdAt: string;
  /** 这一条的评价数（根评价 + 回复） */
  commentCount: number;
}

interface Row {
  id: string;
  sport: string;
  note: string | null;
  date_key: string;
  time: number;
  thumb: string | null;
  photos?: string[];
  created_at: string;
  comment_count?: number;
}

function toCheckin(r: Row): SportCheckin {
  return {
    id: r.id,
    sport: r.sport,
    note: r.note ?? "",
    dateKey: r.date_key,
    time: Number(r.time),
    thumb: r.thumb ?? null,
    ...(r.photos?.length ? { photos: r.photos } : {}),
    createdAt: r.created_at,
    commentCount: Number(r.comment_count ?? 0),
  };
}

/** 运动的评价存在评价表里，entry_id 写成 'sport:' + 打卡 id：和某一餐的评价共用一张表，靠前缀区分。 */
export const sportCommentKey = (checkinId: string) => `sport:${checkinId}`;

/* ---------------- 离线模式（不登录）：全套走本机 IndexedDB ---------------- */

function localToCheckin(r: LocalSport): SportCheckin {
  return {
    id: r.id,
    sport: r.sport,
    note: r.note,
    dateKey: r.dateKey,
    time: r.time,
    thumb: r.thumb,
    ...(r.photos.length ? { photos: r.photos } : {}),
    createdAt: r.createdAt,
    commentCount: 0,
  };
}

async function localFind(id: string): Promise<LocalSport | undefined> {
  return (await allSport()).find((r) => r.id === id);
}

/** 离线版「我的运动」：和 get_my_sport 同一个算法，只是数据在本机。 */
async function localMySport(
  weekStart: string,
  month: string,
  today: string,
  offset: number,
): Promise<MySport> {
  const all = await allSport();
  const week = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
    .map((dateKey) => ({ dateKey, count: all.filter((r) => r.dateKey === dateKey).length }))
    .filter((w) => w.count > 0);
  const monthRows = all.filter((r) => r.dateKey.startsWith(`${month}-`));
  const bySport = new Map<string, number>();
  for (const r of monthRows) bySport.set(r.sport, (bySport.get(r.sport) ?? 0) + 1);
  return {
    week,
    month: {
      days: new Set(monthRows.map((r) => r.dateKey)).size,
      total: monthRows.length,
      bySport: [...bySport]
        .map(([sport, count]) => ({ sport, count }))
        .sort((a, b) => b.count - a.count || (a.sport < b.sport ? -1 : 1)),
    },
    today: all.filter((r) => r.dateKey === today).map(localToCheckin),
    recent: all.slice(offset, offset + LOCAL_PAGE).map(localToCheckin),
    more: all.length > offset + LOCAL_PAGE,
  };
}

/** 离线版运动动态：只有自己的打卡（本地模式没有群友数据）。 */
async function localFeed(): Promise<SportFeedItem[]> {
  return (await allSport()).slice(0, 24).map((r) => ({
    uid: LOCAL_UID,
    nickname: "我",
    avatar: null,
    id: r.id,
    sport: r.sport,
    note: r.note,
    dateKey: r.dateKey,
    time: r.time,
    thumb: r.thumb,
    photo: r.photo ?? r.thumb,
    photos: r.photos,
    commentCount: 0,
  }));
}

const LIST_SELECT = "id,sport,note,date_key,time,thumb,created_at";

/** 我的运动：今天、本周、本月、我的记录，一次拿回。 */
export interface MySport {
  /** 显示的这一周里有运动的日子和当天的次数 */
  week: { dateKey: string; count: number }[];
  month: { days: number; total: number; bySport: { sport: string; count: number }[] };
  today: SportCheckin[];
  /** 我的记录（按日期从近到远），从 offset 起的一页 */
  recent: SportCheckin[];
  /** 后面还有没有更多 */
  more: boolean;
}

/** 读我的运动（1 次请求）。weekStart = 周一 YYYY-MM-DD；month = YYYY-MM；today = 手机上的今天。 */
export async function fetchMySport(
  weekStart: string,
  month: string,
  today: string,
  offset = 0,
): Promise<MySport> {
  if (localModeEnabled()) return localMySport(weekStart, month, today, offset);
  const res = await authedFetch(`/v1/rdb/rest/rpc/get_my_sport`, {
    method: "POST",
    body: JSON.stringify({
      p_week_start: weekStart,
      p_month: month,
      p_today: today,
      p_offset: offset,
      p_limit: 20,
    }),
  });
  if (!res.ok) throw new Error(`读取运动记录失败（HTTP ${res.status}）`);
  const b = (await res.json().catch(() => null)) as {
    week?: { date_key: string; count: number }[];
    month?: { days?: number; total?: number; by_sport?: { sport: string; count: number }[] };
    today?: Row[];
    recent?: Row[];
    more?: boolean;
  } | null;
  return {
    week: (b?.week ?? []).map((w) => ({ dateKey: w.date_key, count: Number(w.count) })),
    month: {
      days: Number(b?.month?.days ?? 0),
      total: Number(b?.month?.total ?? 0),
      bySport: (b?.month?.by_sport ?? []).map((s) => ({ sport: s.sport, count: Number(s.count) })),
    },
    today: (b?.today ?? []).map(toCheckin),
    recent: (b?.recent ?? []).map(toCheckin),
    more: !!b?.more,
  };
}

/** 我的运动打卡日期集合（运动页月历标色用；离线走本机，登录一次轻量查询只取日期列）。 */
export async function fetchMySportDates(): Promise<Set<string>> {
  if (localModeEnabled()) return new Set((await allSport()).map((r) => r.dateKey));
  const me = cloudUser();
  if (!me) return new Set();
  const res = await authedFetch(
    `/v1/rdb/rest/sport_checkins?uid=eq.${encodeURIComponent(me.uid)}&select=date_key`,
  );
  if (!res.ok) throw new Error(`读取运动日期失败（HTTP ${res.status}）`);
  const rows = (await res.json().catch(() => [])) as Array<{ date_key: string }>;
  return new Set(rows.map((r) => r.date_key));
}

/** 动态里的一条运动打卡：谁、什么运动、什么时候、备注、缩略图、评价数。 */
export interface SportFeedItem {
  uid: string;
  nickname: string;
  avatar: string | null;
  id: string;
  sport: string;
  note: string;
  dateKey: string;
  time: number;
  thumb: string | null;
  /** 大图（第 1 张）的链接；动态卡片的多图排版用它（没有时退回 thumb） */
  photo: string | null;
  /** 附加照片（第 2~9 张）的链接；动态卡片照饮食卡片排多图 */
  photos: string[];
  commentCount: number;
}

/** 公开群友最近 N 天的运动打卡（新→旧，最多 24 条）；给了 uid / date 就是某人某一天的。 */
export async function fetchSportFeed(
  opts: { days?: number; uid?: string; date?: string } = {},
): Promise<SportFeedItem[]> {
  if (localModeEnabled()) return localFeed();
  const res = await authedFetch(`/v1/rdb/rest/rpc/get_sport_feed`, {
    method: "POST",
    body: JSON.stringify({
      p_days: opts.days ?? 30,
      ...(opts.uid ? { p_uid: opts.uid } : {}),
      ...(opts.date ? { p_date: opts.date } : {}),
    }),
  });
  if (!res.ok) throw new Error(`运动动态加载失败（HTTP ${res.status}）`);
  const rows = (await res.json().catch(() => null)) as Array<Record<string, unknown>> | null;
  return (rows ?? []).map((r) => ({
    uid: String(r.uid ?? ""),
    nickname: (r.nickname as string) ?? "",
    avatar: (r.avatar as string) ?? null,
    id: String(r.id ?? ""),
    sport: (r.sport as string) ?? "",
    note: (r.note as string) ?? "",
    dateKey: (r.date_key as string) ?? "",
    time: Number(r.time ?? 0),
    thumb: (r.thumb as string) ?? null,
    photo: (r.photo as string) ?? null,
    photos: Array.isArray(r.photos) ? (r.photos as string[]) : [],
    commentCount: Number(r.comment_count ?? 0),
  }));
}

export interface SportLeaderRow {
  uid: string;
  nickname: string;
  avatar: string | null;
  /** 这一周有运动的天数（一天打卡几次都算 1 天） */
  days: number;
  /** 这一周打卡的总次数 */
  total: number;
}

/** 本周（自 weekStart 周一起）各公开群友的运动天数 / 次数排名：天数多的在前，0 天的也在榜上。 */
export async function fetchSportLeaderboard(weekStart: string): Promise<SportLeaderRow[]> {
  if (localModeEnabled()) return []; // 离线模式没有群友，榜单为空
  const res = await authedFetch(`/v1/rdb/rest/rpc/get_sport_week_leaderboard`, {
    method: "POST",
    body: JSON.stringify({ p_week_start: weekStart }),
  });
  if (!res.ok) throw new Error(`运动榜加载失败（HTTP ${res.status}）`);
  const rows = (await res.json().catch(() => null)) as Array<Record<string, unknown>> | null;
  return (rows ?? []).map((r) => ({
    uid: String(r.uid ?? ""),
    nickname: (r.nickname as string) ?? "",
    avatar: (r.avatar as string) ?? null,
    days: Number(r.days ?? 0),
    total: Number(r.total ?? 0),
  }));
}

/** 打卡。返回写入的那一条（写入的同时带回来，不用再查）。 */
export async function addSportCheckin(input: {
  sport: string;
  note: string;
  dateKey: string;
  thumb?: string | null;
  photo?: string | null;
  /** 附加照片（第 2~9 张）的仓库链接 */
  photos?: string[];
}): Promise<SportCheckin> {
  if (localModeEnabled()) {
    const record: LocalSport = {
      id: crypto.randomUUID(),
      uid: LOCAL_UID,
      sport: input.sport,
      note: input.note,
      dateKey: input.dateKey,
      time: Date.now(),
      thumb: input.thumb ?? null,
      photo: input.photo ?? null,
      photos: input.photos ?? [],
      createdAt: new Date().toISOString(),
    };
    await putSport(record);
    return localToCheckin(record);
  }
  const me = cloudUser();
  if (!me) throw new Error("登录后才能打卡");
  const res = await authedFetch(`/v1/rdb/rest/sport_checkins?select=${LIST_SELECT}`, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      uid: me.uid,
      sport: input.sport,
      note: input.note,
      date_key: input.dateKey,
      time: Date.now(),
      ...(input.thumb ? { thumb: input.thumb } : {}),
      ...(input.photo ? { photo: input.photo } : {}),
      ...(input.photos?.length ? { photos: input.photos } : {}),
    }),
  });
  if (!res.ok) {
    if (res.status === 401) throw new Error("登录已过期，请重新登录后再打卡。");
    throw new Error(`打卡失败（HTTP ${res.status}）`);
  }
  const rows = (await res.json().catch(() => null)) as Row[] | null;
  const row = rows?.[0];
  if (!row) throw new Error("没有收到打卡结果，请回到运动页刷新看看。");
  return toCheckin(row);
}

/** 删除自己的一条打卡（照片一起删）。 */
export async function deleteSportCheckin(id: string): Promise<void> {
  if (localModeEnabled()) return deleteSport(id);
  const res = await authedFetch(`/v1/rdb/rest/sport_checkins?id=eq.${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok && res.status !== 204) throw new Error(`删除失败（HTTP ${res.status}）`);
}

/** 改一条打卡时能改的字段。日期和时间不能改；没给的字段不动。 */
export interface SportCheckinPatch {
  sport?: string;
  note?: string;
  thumb?: string | null;
  photo?: string | null;
  /** 附加照片（第 2~9 张）的仓库链接；给空数组 = 只留第 1 张 */
  photos?: string[] | null;
}

/**
 * 改自己的一条打卡，只传改了的字段（没换照片就不用把大图再传一遍）。
 * 返回改完的那一条（带大图），不用再查。只能改自己的，靠数据库的行级规则。
 */
export async function updateSportCheckin(
  id: string,
  patch: SportCheckinPatch,
): Promise<SportCheckinDetail> {
  if (localModeEnabled()) {
    const r = await localFind(id);
    if (!r) throw new Error("没有收到修改结果，请回到运动页刷新看看。");
    if (patch.sport !== undefined) r.sport = patch.sport;
    if (patch.note !== undefined) r.note = patch.note;
    if (patch.thumb !== undefined) r.thumb = patch.thumb;
    if (patch.photo !== undefined) r.photo = patch.photo;
    if (patch.photos !== undefined) r.photos = patch.photos ?? [];
    await putSport(r);
    return { ...localToCheckin(r), photo: r.photo, photos: r.photos, uid: r.uid };
  }
  const me = cloudUser();
  if (!me) throw new Error("登录后才能修改");
  const res = await authedFetch(
    `/v1/rdb/rest/sport_checkins?id=eq.${encodeURIComponent(id)}&select=uid,${LIST_SELECT},photo,photos`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(patch),
    },
  );
  if (!res.ok) {
    if (res.status === 401) throw new Error("登录已过期，请重新登录后再修改。");
    throw new Error(`修改失败（HTTP ${res.status}）`);
  }
  const rows = (await res.json().catch(() => null)) as
    | (Row & {
        photo: string | null;
        photos?: string[];
        uid: string;
      })[]
    | null;
  const r = rows?.[0];
  // 这一条已经被删掉时，数据库不报错，只是什么都没改、什么都不返回
  if (!r) throw new Error("没有收到修改结果，请回到运动页刷新看看。");
  return { ...toCheckin(r), photo: r.photo ?? null, photos: r.photos ?? [], uid: r.uid };
}

/** 详情页用的一条：带大图和附加照片。对方不公开或已删除时返回 null。 */
export type SportCheckinDetail = SportCheckin & {
  photo: string | null;
  photos: string[];
  uid: string;
};

export async function fetchSportCheckin(id: string): Promise<SportCheckinDetail | null> {
  if (localModeEnabled()) {
    const r = await localFind(id);
    return r ? { ...localToCheckin(r), photo: r.photo, photos: r.photos, uid: r.uid } : null;
  }
  const res = await authedFetch(
    `/v1/rdb/rest/sport_checkins?id=eq.${encodeURIComponent(id)}&select=uid,${LIST_SELECT},photo,photos`,
  );
  if (!res.ok) throw new Error(`读取这条打卡失败（HTTP ${res.status}）`);
  const rows = (await res.json().catch(() => [])) as (Row & {
    photo: string | null;
    uid: string;
  })[];
  const r = rows?.[0];
  return r ? { ...toCheckin(r), photo: r.photo ?? null, photos: r.photos ?? [], uid: r.uid } : null;
}

/** 只取一条打卡的大图（列表里点缩略图看大图用）。 */
export async function fetchSportPhoto(id: string): Promise<string | null> {
  if (localModeEnabled()) return (await localFind(id))?.photo ?? null;
  const res = await authedFetch(
    `/v1/rdb/rest/sport_checkins?id=eq.${encodeURIComponent(id)}&select=photo`,
  );
  if (!res.ok) throw new Error(`读取大图失败（HTTP ${res.status}）`);
  const rows = (await res.json().catch(() => [])) as { photo: string | null }[];
  return rows?.[0]?.photo ?? null;
}

/* ------------------------------------------------------------------ */
/* 作者的昵称和头像（详情页头部用）                                       */
/* ------------------------------------------------------------------ */

export interface SportAuthor {
  nickname: string;
  avatar: string | null;
}

const authors = new Map<string, SportAuthor>();
let authorsAt = 0;
const AUTHORS_TTL = 3 * 60_000;

/** 动态流里带回来的作者信息先记着，详情页就不必再查名单。 */
export function rememberAuthor(uid: string, nickname: string, avatar: string | null): void {
  if (uid) authors.set(uid, { nickname: nickname ?? "", avatar: avatar ?? null });
}

export function knownAuthor(uid: string): SportAuthor | null {
  return authors.get(uid) ?? null;
}

/** 查一位公开群友的昵称和头像；名单 3 分钟内只查一次。查不到返回 null。 */
export async function fetchAuthor(uid: string): Promise<SportAuthor | null> {
  const hit = authors.get(uid);
  if (hit && Date.now() - authorsAt < AUTHORS_TTL) return hit;
  const list = await listPublicUsers();
  for (const p of list) authors.set(p.uid, { nickname: p.nickname, avatar: p.avatar });
  authorsAt = Date.now();
  return authors.get(uid) ?? null;
}

/* ------------------------------------------------------------------ */
/* 照片                                                                 */
/* ------------------------------------------------------------------ */

/** 大图长边 1024、缩略图长边 200（和需求文档一致）。 */
const PHOTO_SIDE = 1024;
const PHOTO_QUALITY = 0.82;
const THUMB_SIDE = 200;
const THUMB_QUALITY = 0.72;

async function resizeToDataUrl(
  bitmap: ImageBitmap,
  side: number,
  quality: number,
): Promise<string> {
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("这个浏览器读不了图片");
  ctx.drawImage(bitmap, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", quality);
}

/**
 * 运动照片存两份：大图和缩略图，都是 JPEG data URL（和评论配图一样存在数据库里）。
 * 做法和记一餐的照片一样（createImageBitmap + 画布缩放），只是尺寸不同。
 */
export async function prepareSportPhoto(file: Blob): Promise<{ photo: string; thumb: string }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const [photo, thumb] = await Promise.all([
      resizeToDataUrl(bitmap, PHOTO_SIDE, PHOTO_QUALITY),
      resizeToDataUrl(bitmap, THUMB_SIDE, THUMB_QUALITY),
    ]);
    return { photo, thumb };
  } finally {
    bitmap.close();
  }
}
