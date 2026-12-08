/**
 * 云端账号与数据同步：HTTP 网关直连（不依赖 SDK）。
 * - 登录：POST /auth/v1/signin（用户名密码，管理员在控制台创建账号）
 * - 续期：POST /auth/v1/token（grant_type=refresh_token）
 * - 数据：/v1/rdb/rest/diary_snapshots（Bearer Token + RLS 按用户隔离）
 * - Publishable Key 为公开凭据（默认拒绝：仅放行开了 RLS 的表），可安全放前端。
 */
import { allEntries, photoDataUrl } from "../data/db";
import type { Snapshot } from "../data/sync";

const ENV_ID = "mygo-checkin-d2gt2ayisf7cb9c9d";
export const GATEWAY = `https://${ENV_ID}.api.tcloudbasegateway.com`;
const STORE_KEY = "cloud-session";
const USERNAME_KEY = "cloud-username";
const LOCAL_MODE_KEY = "cloud-local-mode";

/** 跳过登录的本地模式：记录只存本机浏览器，不上云。 */
export function localModeEnabled(): boolean {
  try {
    return localStorage.getItem(LOCAL_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setLocalMode(on: boolean): void {
  try {
    if (on) localStorage.setItem(LOCAL_MODE_KEY, "1");
    else localStorage.removeItem(LOCAL_MODE_KEY);
  } catch {
    // 存储不可用时忽略：下次打开回到登录页
  }
}

export interface CloudUser {
  uid: string;
  username: string;
}

interface CloudSession {
  token: string;
  refresh: string;
  /** 本地毫秒时间戳的过期时刻。 */
  expiresAt: number;
  uid: string;
  username: string;
}

function loadSession(): CloudSession | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as CloudSession;
    if (!session.token || !session.uid) return null;
    return session;
  } catch {
    return null;
  }
}

function saveSession(session: CloudSession): void {
  localStorage.setItem(STORE_KEY, JSON.stringify(session));
  localStorage.setItem(USERNAME_KEY, session.username);
}

function clearSession(): void {
  localStorage.removeItem(STORE_KEY);
  localStorage.removeItem(USERNAME_KEY);
}

/** 从 JWT 里解出 sub（即用户 ID）。 */
function decodeSub(jwt: string): string {
  try {
    const payload = jwt.split(".")[1] ?? "";
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    return typeof json?.sub === "string" ? json.sub : "";
  } catch {
    return "";
  }
}

let refreshing: Promise<CloudSession | null> | null = null;

/** 用 refresh_token 换新令牌；失败返回 null 并清掉本地会话。 */
function refreshSession(session: CloudSession): Promise<CloudSession | null> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${GATEWAY}/auth/v1/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grant_type: "refresh_token", refresh_token: session.refresh }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as {
        access_token: string;
        refresh_token?: string;
        expires_in?: number;
      };
      const renewed: CloudSession = {
        token: body.access_token,
        refresh: body.refresh_token ?? session.refresh,
        expiresAt: Date.now() + (body.expires_in ?? 7200) * 1000,
        uid: session.uid,
        username: session.username,
      };
      saveSession(renewed);
      return renewed;
    } catch {
      clearSession();
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** 带登录态的请求：自动附带 Bearer，过期自动续期并重试一次。（运动打卡的请求也走它） */
export async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  let session = loadSession();
  if (!session) throw new Error("未登录，请先登录云端账号");
  if (session.expiresAt - Date.now() < 60_000) {
    const renewed = await refreshSession(session);
    if (!renewed) throw new Error("登录已过期，请重新登录");
    session = renewed;
  }
  const doFetch = (token: string) =>
    fetch(`${GATEWAY}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(init.headers ?? {}),
      },
    });
  let res = await doFetch(session.token);
  if (res.status === 401) {
    const renewed = await refreshSession(session);
    if (!renewed) throw new Error("登录已过期，请重新登录");
    res = await doFetch(renewed.token);
  }
  return res;
}

/** 当前登录的云端账号；未登录返回 null。 */
export function cloudUser(): CloudUser | null {
  const session = loadSession();
  return session ? { uid: session.uid, username: session.username } : null;
}

/** 用户名密码登录（账号由管理员在控制台创建）。 */
export async function cloudSignIn(username: string, password: string): Promise<CloudUser> {
  const res = await fetch(`${GATEWAY}/auth/v1/signin`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    sub?: string;
    error_description?: string;
    message?: string;
  };
  if (!res.ok || !body.access_token) {
    const reason = body.error_description || body.message || "用户名或密码不正确";
    throw new Error(`登录失败：${reason}`);
  }
  const uid = body.sub || decodeSub(body.access_token);
  const session: CloudSession = {
    token: body.access_token,
    refresh: body.refresh_token ?? "",
    expiresAt: Date.now() + (body.expires_in ?? 7200) * 1000,
    uid,
    username,
  };
  saveSession(session);
  return { uid, username };
}

export async function cloudSignOut(): Promise<void> {
  clearSession();
}

/** 拉取云端快照与头像；云端还没有数据时快照为 null。 */
export async function pullSnapshot(uid: string): Promise<{
  snapshot: Snapshot | null;
  avatar: string | null;
  isPublic: boolean;
  nickname: string;
  readAt: string | null;
}> {
  const res = await authedFetch(
    `/v1/rdb/rest/diary_snapshots?uid=eq.${encodeURIComponent(uid)}&select=uid,data,avatar,updated_at,is_public,nickname,comments_read_at`,
  );
  if (!res.ok) throw new Error(`云端读取失败（HTTP ${res.status}）`);
  const rows = (await res.json()) as Array<{
    data: Snapshot;
    avatar?: string;
    is_public?: boolean;
    nickname?: string | null;
    comments_read_at?: string | null;
  }>;
  const row = rows?.[0];
  return {
    snapshot: row?.data ?? null,
    avatar: row?.avatar ?? null,
    isPublic: row?.is_public !== false,
    nickname: row?.nickname ?? "",
    readAt: row?.comments_read_at ?? null,
  };
}

/** 保存头像到自己的数据行。 */
export async function saveAvatarColumn(uid: string, avatar: string): Promise<void> {
  const res = await authedFetch(`/v1/rdb/rest/diary_snapshots?uid=eq.${encodeURIComponent(uid)}`, {
    method: "PATCH",
    body: JSON.stringify({ avatar }),
  });
  if (!res.ok && res.status !== 204) {
    throw new Error(`头像保存失败（HTTP ${res.status}）`);
  }
}

/** 把快照写入云端（按 uid 一行，存在则覆盖；avatar 可选携带）。 */
export async function pushSnapshot(
  uid: string,
  snapshot: Snapshot,
  avatar?: string | null,
): Promise<void> {
  const res = await authedFetch(`/v1/rdb/rest/diary_snapshots`, {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({
      uid,
      data: snapshot,
      ...(avatar ? { avatar } : {}),
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok && res.status !== 204) {
    throw new Error(`云端写入失败（HTTP ${res.status}）`);
  }
}

/** 获取当前用户信息（含昵称和已绑定的邮箱；未绑定时 email 为空字符串）。 */
export async function fetchMe(): Promise<{
  uid: string;
  nickname: string;
  email: string;
} | null> {
  const res = await authedFetch(`/auth/v1/user/me`);
  if (!res.ok) return null;
  const body = (await res.json().catch(() => ({}))) as {
    uid?: string;
    user_id?: string;
    name?: string;
    email?: string | null;
  };
  const uid = body?.uid || body?.user_id;
  if (!uid) return null;
  return { uid, nickname: body.name ?? "", email: body.email ?? "" };
}

/** 修改自己的昵称。 */
export async function updateNickname(nickname: string): Promise<void> {
  const res = await authedFetch(`/auth/v1/user/basic/edit`, {
    method: "POST",
    body: JSON.stringify({ nickname }),
  });
  if (!res.ok) throw new Error(`昵称修改失败（HTTP ${res.status}）`);
}

/** 向账号绑定的邮箱发送改密验证码（需已绑定邮箱，否则接口会报错）。 */
export async function sendPasswordCode(): Promise<void> {
  const res = await authedFetch(`/auth/v1/user/reauthenticate`, {
    method: "POST",
    body: JSON.stringify({ verify_opt: "email_code" }),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error_description?: string } | null;
    throw new Error(detail?.error_description || `验证码发送失败（HTTP ${res.status}）`);
  }
}

/** 用邮箱验证码 + 新密码修改密码（成功后其他设备会被退出登录）。 */
export async function updatePasswordWithCode(
  verifyCode: string,
  newPassword: string,
): Promise<void> {
  const res = await authedFetch(`/auth/v1/user/password`, {
    method: "PATCH",
    body: JSON.stringify({ verify_code: verifyCode, new_password: newPassword }),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error_description?: string } | null;
    throw new Error(detail?.error_description || `密码修改失败（HTTP ${res.status}）`);
  }
}

/* ------------------------------------------------------------------ */
/* 邮箱绑定（绑定后不可更换）                                            */
/* ------------------------------------------------------------------ */

type AuthError = { error_code?: number; error_description?: string; message?: string };

/** 给待绑定的邮箱发验证码（6 位数字，10 分钟内有效，同一邮箱 60 秒只能发一次）。 */
export async function sendEmailBindCode(
  email: string,
): Promise<{ verificationId: string; expiresIn: number }> {
  const res = await fetch(`${GATEWAY}/auth/v1/verification`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target: "ANY", email }),
  });
  const body = (await res.json().catch(() => ({}))) as AuthError & {
    verification_id?: string;
    expires_in?: number;
  };
  if (!res.ok || !body?.verification_id) {
    const text = body?.error_description || body?.message || "";
    if (body?.error_code === 4029) throw new Error("发送太频繁，请 60 秒后再试。");
    // 服务端只接受字母/数字/下划线/点/横线组成的常规邮箱，带 + 号的别名地址会被拒
    if (/SendVerificationCodeRequest\.Email/i.test(text)) {
      throw new Error("这个邮箱地址的格式不受支持，请检查后重试（不支持带 + 号的地址）。");
    }
    if (res.status >= 500) throw new Error("验证码服务暂时不可用，请稍后重试。");
    throw new Error(text || `验证码发送失败（HTTP ${res.status}）`);
  }
  return { verificationId: body.verification_id, expiresIn: body.expires_in ?? 600 };
}

/** 绑定凭证失效时 bindMyEmail 抛出的错误信息；界面据此清掉缓存的凭证。 */
export const EMAIL_CODE_EXPIRED = "验证码已失效，请重新发送验证码。";

/**
 * 校验邮箱验证码，换取绑定用的凭证（10 分钟内有效）。
 * 验证码只能校验成功一次，所以凭证由界面缓存，密码输错重试时不必重新发验证码。
 */
export async function verifyEmailBindCode(verificationId: string, code: string): Promise<string> {
  const res = await fetch(`${GATEWAY}/auth/v1/verification/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ verification_id: verificationId, verification_code: code }),
  });
  const body = (await res.json().catch(() => ({}))) as AuthError & {
    verification_token?: string;
  };
  if (!res.ok || !body?.verification_token) {
    throw new Error(
      res.status >= 500
        ? "验证服务暂时不可用，请稍后重试。"
        : "验证码不正确或已过期（10 分钟内有效），请重新发送。",
    );
  }
  return body.verification_token;
}

/**
 * 绑定邮箱：用登录密码确认身份 → 写入（官方流程 = sudo_token + verification_token）。
 * 回查读到邮箱后才算成功。
 */
export async function bindMyEmail(
  email: string,
  password: string,
  verificationToken: string,
): Promise<void> {
  const sudoRes = await authedFetch(`/auth/v1/user/sudo`, {
    method: "POST",
    body: JSON.stringify({ password }),
  });
  const sudo = (await sudoRes.json().catch(() => ({}))) as AuthError & { sudo_token?: string };
  if (!sudoRes.ok || !sudo?.sudo_token) {
    const wrongPassword =
      sudoRes.status === 400 || sudoRes.status === 401 || sudoRes.status === 403;
    const detail = sudo?.error_description || sudo?.message || `HTTP ${sudoRes.status}`;
    throw new Error(
      wrongPassword
        ? "登录密码不正确，无法确认是你本人。"
        : `确认身份失败（${detail}），请稍后重试。`,
    );
  }
  const editRes = await authedFetch(`/auth/v1/user/basic/edit`, {
    method: "POST",
    body: JSON.stringify({
      email,
      verification_token: verificationToken,
      sudo_token: sudo.sudo_token,
    }),
  });
  if (!editRes.ok) {
    const detail = (await editRes.json().catch(() => ({}))) as AuthError;
    const text = detail?.error_description || detail?.message || "";
    if (/已被|already|occupied|in use/i.test(text)) {
      throw new Error("这个邮箱已经被其他账号使用，请换一个邮箱。");
    }
    if (/verification_token|token.*(invalid|expired)|(invalid|expired).*token/i.test(text)) {
      throw new Error(EMAIL_CODE_EXPIRED);
    }
    throw new Error(text ? `邮箱绑定失败：${text}` : `邮箱绑定失败（HTTP ${editRes.status}）`);
  }
  const me = await fetchMe();
  if (me?.email.toLowerCase() !== email.toLowerCase()) {
    throw new Error("绑定好像没有生效，请关闭个人资料后重新打开查看。");
  }
}

/* ------------------------------------------------------------------ */
/* 自助注册（完全开放）：邮箱收验证码 → 自选用户名 + 自设密码，注册即登录  */
/* ------------------------------------------------------------------ */

export interface SignUpInput {
  email: string;
  /** 发验证码时拿到的凭证 id（sendEmailBindCode 的返回） */
  verificationId: string;
  /** 邮箱收到的 6 位验证码 */
  code: string;
  username: string;
  password: string;
}

/** 注册接口的报错原文 → 人话；识别不了的返回 null（调用方再兜底）。
 *  实测过的原文：邮箱被占 = 409「user <邮箱> 已存在」；用户名被占 = 409「username already used by other」。 */
function signUpFailText(raw: string, errorCode?: number): string | null {
  if (errorCode === 6 || /已存在|already/i.test(raw)) {
    return /username/i.test(raw)
      ? "这个用户名已被占用，换一个试试。"
      : "这个邮箱已经注册过账号，直接登录即可。";
  }
  if (/username/i.test(raw)) return "用户名要 5~24 个字符。";
  if (/password/i.test(raw)) return "密码至少 8 位，需包含大小写字母、数字和特殊字符。";
  if (/verification_token|token|jwt/i.test(raw)) return EMAIL_CODE_EXPIRED;
  return null;
}

/** 自助注册：校验验证码换凭证 → 提交注册。成功直接写入登录态（不用再输一遍账号密码）。 */
export async function signUpWithEmail(input: SignUpInput): Promise<CloudUser> {
  const verificationToken = await verifyEmailBindCode(input.verificationId, input.code);
  const res = await fetch(`${GATEWAY}/auth/v1/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: input.email,
      verification_token: verificationToken,
      username: input.username,
      password: input.password,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as AuthError & {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    sub?: string;
  };
  if (!res.ok) {
    const raw = body.error_description || body.message || `HTTP ${res.status}`;
    throw new Error(signUpFailText(raw, body.error_code) ?? `注册失败：${raw}`);
  }
  // 接口文档说成功响应和登录同构（带 access_token）；万一平台只回空壳，账号其实已经建好，
  // 提示用新账号登录一次即可，不算注册失败
  if (!body.access_token) {
    throw new Error("注册成功，但没有自动登录，请返回用新账号登录一次。");
  }
  const uid = body.sub || decodeSub(body.access_token);
  saveSession({
    token: body.access_token,
    refresh: body.refresh_token ?? "",
    expiresAt: Date.now() + (body.expires_in ?? 7200) * 1000,
    uid,
    username: input.username,
  });
  return { uid, username: input.username };
}

/* ------------------------------------------------------------------ */
/* 群友公开记录与评价                                                   */
/* ------------------------------------------------------------------ */

export interface PublicPeer {
  uid: string;
  nickname: string;
  avatar: string | null;
  updatedAt: string;
  /** 被群主隐藏的账号：普通人看不见，群主可见并可恢复。 */
  hidden: boolean;
}

export interface PublicComment {
  id: string;
  targetUid: string;
  authorUid: string;
  authorName: string;
  dateKey: string;
  body: string;
  createdAt: string;
  /** 回复的目标评论 id；null = 根评论。 */
  parentId: string | null;
  /** 评论配图（data URL）。 */
  photo: string | null;
  /** 评价的是哪一餐（记录 id）。null = 按天的旧评价或「催记录」提醒。 */
  entryId: string | null;
}

/** 「催 TA 记录」发出去的那句话；按天的提醒靠它和旧评价区分。 */
export const NUDGE_TEXT = "今天吃了什么？记得来记录一下哦！";

interface CommentRow {
  id: string;
  target_uid: string;
  author_uid: string;
  author_name: string | null;
  date_key: string;
  body: string;
  created_at: string;
  parent_id?: string | null;
  photo?: string | null;
  entry_id?: string | null;
}

function toComments(rows: CommentRow[]): PublicComment[] {
  return (rows ?? []).map((r) => ({
    id: r.id,
    targetUid: r.target_uid,
    authorUid: r.author_uid,
    authorName: r.author_name ?? "",
    dateKey: r.date_key,
    body: r.body,
    createdAt: r.created_at,
    parentId: r.parent_id ?? null,
    photo: r.photo ?? null,
    entryId: r.entry_id ?? null,
  }));
}

const COMMENT_SELECT =
  "id,target_uid,author_uid,author_name,date_key,body,created_at,parent_id,photo,entry_id";

/** 修改自己的公开状态（可顺带把昵称写进公开名单）。 */
export async function setVisibility(
  uid: string,
  isPublic: boolean,
  nickname?: string,
): Promise<void> {
  const res = await authedFetch(`/v1/rdb/rest/diary_snapshots?uid=eq.${encodeURIComponent(uid)}`, {
    method: "PATCH",
    body: JSON.stringify({
      is_public: isPublic,
      ...(nickname !== undefined ? { nickname } : {}),
    }),
  });
  if (!res.ok && res.status !== 204) throw new Error(`保存失败（HTTP ${res.status}）`);
}

/** 读自己的公开状态与公开名单里的昵称。 */
export async function fetchMyVisibility(
  uid: string,
): Promise<{ isPublic: boolean; nickname: string }> {
  const res = await authedFetch(
    `/v1/rdb/rest/diary_snapshots?uid=eq.${encodeURIComponent(uid)}&select=is_public,nickname`,
  );
  if (!res.ok) throw new Error(`读取公开状态失败（HTTP ${res.status}）`);
  const rows = (await res.json().catch(() => [])) as Array<{
    is_public?: boolean;
    nickname?: string | null;
  }>;
  const row = rows?.[0];
  return { isPublic: row?.is_public !== false, nickname: row?.nickname ?? "" };
}

/** 把昵称写进自己的行（群友名单显示用）。 */
export async function saveNicknameColumn(uid: string, nickname: string): Promise<void> {
  if (!nickname) return;
  const res = await authedFetch(`/v1/rdb/rest/diary_snapshots?uid=eq.${encodeURIComponent(uid)}`, {
    method: "PATCH",
    body: JSON.stringify({ nickname }),
  });
  if (!res.ok && res.status !== 204) throw new Error(`昵称同步失败（HTTP ${res.status}）`);
}

/** 当前公开了饮食记录的群友名单。 */
export async function listPublicUsers(): Promise<PublicPeer[]> {
  const res = await authedFetch(`/v1/rdb/rest/rpc/list_public_users`, {
    method: "POST",
    body: "{}",
  });
  if (!res.ok) throw new Error(`读取群友名单失败（HTTP ${res.status}）`);
  const rows = (await res.json()) as Array<{
    uid: string;
    nickname: string | null;
    avatar: string | null;
    updated_at: string;
    hidden: boolean | null;
  }>;
  return (rows ?? []).map((r) => ({
    uid: r.uid,
    nickname: r.nickname ?? "",
    avatar: r.avatar ?? null,
    updatedAt: r.updated_at,
    hidden: !!r.hidden,
  }));
}

/** 群主隐藏/恢复一位群友（数据库函数里校验只有 uid=user01 能调用；隐藏可逆，数据不删）。 */
export async function setPeerHidden(uid: string, hidden: boolean): Promise<void> {
  const res = await authedFetch(`/v1/rdb/rest/rpc/set_peer_hidden`, {
    method: "POST",
    body: JSON.stringify({ p_uid: uid, p_hidden: hidden }),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(detail?.message || `操作失败（HTTP ${res.status}）`);
  }
}

/** 公开页里的一条记录：同步快照里的记录，加上这一餐的评价数（get_public_day 顺带算出来的）。 */
export type PublicEntry = Snapshot["entries"][number] & { comment_count?: number };

export interface PublicDay {
  uid: string;
  nickname: string;
  avatar: string | null;
  entries: PublicEntry[];
}

/** 看某人某天的饮食记录（数据库只吐条目，教练聊天等隐私不会出库；TA 隐藏时返回 null）。 */
export async function fetchPublicDay(uid: string, date: string): Promise<PublicDay | null> {
  // 离线模式：看的就是自己本机的记录
  if (localModeEnabled()) {
    const list = (await allEntries()).filter((e) => e.date === date);
    const entries = await Promise.all(
      list.map(async ({ photo, photos, ...e }) => ({
        ...e,
        ...(photo ? { photo: await photoDataUrl(photo) } : {}),
        ...(photos?.length
          ? { photos: await Promise.all(photos.map((p) => photoDataUrl(p))) }
          : {}),
      })),
    );
    return { uid, nickname: "我", avatar: null, entries };
  }
  const res = await authedFetch(`/v1/rdb/rest/rpc/get_public_day`, {
    method: "POST",
    body: JSON.stringify({ p_uid: uid, p_date: date }),
  });
  if (!res.ok) {
    if (res.status === 403) return null;
    throw new Error(`读取记录失败（HTTP ${res.status}）`);
  }
  const body = (await res.json()) as {
    uid: string;
    nickname: string | null;
    avatar: string | null;
    entries: PublicEntry[];
  } | null;
  if (!body?.uid) return null;
  return {
    uid: body.uid,
    nickname: body.nickname ?? "",
    avatar: body.avatar ?? null,
    entries: Array.isArray(body.entries) ? body.entries : [],
  };
}

/**
 * 评价列表（按时间正序，根评价和回复一起返回）。
 * 给 entryId = 某一餐的评价；不给 = 那一天「按天」的旧评价和催记录提醒。
 */
export async function fetchComments(
  targetUid: string,
  dateKey?: string,
  entryId?: string | null,
): Promise<PublicComment[]> {
  const byDate = dateKey ? `&date_key=eq.${encodeURIComponent(dateKey)}` : "";
  const byEntry = entryId ? `&entry_id=eq.${encodeURIComponent(entryId)}` : "&entry_id=is.null";
  const res = await authedFetch(
    `/v1/rdb/rest/diary_comments?target_uid=eq.${encodeURIComponent(targetUid)}${byDate}${byEntry}&select=${COMMENT_SELECT}&order=created_at.asc`,
  );
  if (!res.ok) throw new Error(`读取评价失败（HTTP ${res.status}）`);
  return toComments(await res.json());
}

/**
 * 写一条评价：评价某一餐（entryId）或提醒对方记录（不给 entryId）；可回复某条评论、可带配图。
 * 返回写入的那条（拿不到时返回 null，调用方自己重新拉列表）。
 */
export async function addComment(
  targetUid: string,
  dateKey: string,
  body: string,
  authorName: string,
  opts: { parentId?: string | null; photo?: string | null; entryId?: string | null } = {},
): Promise<PublicComment | null> {
  const me = cloudUser();
  if (!me) throw new Error("登录后才能评价");
  // return=representation：写入的同时把新评价带回来，省掉再拉一遍列表的那次请求
  const res = await authedFetch(`/v1/rdb/rest/diary_comments?select=${COMMENT_SELECT}`, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      target_uid: targetUid,
      author_uid: me.uid,
      author_name: authorName,
      date_key: dateKey,
      body,
      ...(opts.entryId ? { entry_id: opts.entryId } : {}),
      ...(opts.parentId ? { parent_id: opts.parentId } : {}),
      ...(opts.photo ? { photo: opts.photo } : {}),
    }),
  });
  if (!res.ok) {
    if (res.status === 403) throw new Error("对方已隐藏记录，不能评价。");
    throw new Error(`评价失败（HTTP ${res.status}）`);
  }
  const rows = (await res.json().catch(() => null)) as CommentRow[] | null;
  return toComments(rows ?? []).find((c) => c.body === body) ?? null;
}

/** 收到的评价（别人评我的，最新在前）。 */
export async function fetchMyFeedback(uid: string): Promise<PublicComment[]> {
  const res = await authedFetch(
    `/v1/rdb/rest/diary_comments?target_uid=eq.${encodeURIComponent(uid)}&author_uid=neq.${encodeURIComponent(uid)}&select=${COMMENT_SELECT}&order=created_at.desc&limit=30`,
  );
  if (!res.ok) throw new Error(`读取评价失败（HTTP ${res.status}）`);
  return toComments(await res.json());
}

/** 收到的评价里还没看过的条数。 */
export async function unreadFeedbackCount(uid: string): Promise<number> {
  const mine = await authedFetch(
    `/v1/rdb/rest/diary_snapshots?uid=eq.${encodeURIComponent(uid)}&select=comments_read_at`,
  );
  const rows = (await mine.json().catch(() => [])) as Array<{ comments_read_at: string | null }>;
  const readAt = rows?.[0]?.comments_read_at;
  const gt = readAt ? `&created_at=gt.${encodeURIComponent(readAt)}` : "";
  const res = await authedFetch(
    `/v1/rdb/rest/diary_comments?target_uid=eq.${encodeURIComponent(uid)}&author_uid=neq.${encodeURIComponent(uid)}${gt}&select=id`,
  );
  if (!res.ok) return 0;
  const ids = (await res.json().catch(() => [])) as string[];
  return ids.length;
}

/** 打开收到的评价后标记已读。 */
export async function markFeedbackSeen(uid: string): Promise<void> {
  const res = await authedFetch(`/v1/rdb/rest/diary_snapshots?uid=eq.${encodeURIComponent(uid)}`, {
    method: "PATCH",
    body: JSON.stringify({ comments_read_at: new Date().toISOString() }),
  });
  if (!res.ok && res.status !== 204) throw new Error(`标记已读失败（HTTP ${res.status}）`);
}

/* ------------------------------------------------------------------ */
/* 群友动态流                                                           */
/* ------------------------------------------------------------------ */

export interface FeedItem {
  uid: string;
  nickname: string;
  avatar: string | null;
  entryId: string;
  title: string;
  mealType: string;
  time: number;
  photo: string | null;
  /** 附加照片（第 2 张起），动态流以小图展示在主图下方。 */
  photos: string[];
  notes: string;
  itemNames: string[];
  dateKey: string;
  /** 这一餐的评价数（根评价 + 回复）。 */
  commentCount: number;
}

export interface LeaderRow {
  uid: string;
  nickname: string;
  avatar: string | null;
  /** 本周有记录的天数。 */
  logged: number;
  /** 达标天数（当天总热量在个人目标 ±10% 内）。 */
  onTarget: number;
  avgKcal: number;
}

/** 本周（自 weekStart 周一起）各公开用户的打卡天数/达标天数排名。 */
export async function getWeekLeaderboard(weekStart: string): Promise<LeaderRow[]> {
  if (localModeEnabled()) return []; // 离线模式没有群友，榜单为空
  const res = await authedFetch(`/v1/rdb/rest/rpc/get_week_leaderboard`, {
    method: "POST",
    body: JSON.stringify({ p_week_start: weekStart }),
  });
  if (!res.ok) throw new Error(`榜单加载失败（HTTP ${res.status}）`);
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return (rows ?? []).map((r) => ({
    uid: String(r.uid ?? ""),
    nickname: (r.nickname as string) ?? "",
    avatar: (r.avatar as string) ?? null,
    logged: Number(r.logged ?? 0),
    onTarget: Number(r.on_target ?? 0),
    avgKcal: Number(r.avg_kcal ?? 0),
  }));
}

/** 公开用户最近 N 天的记录（新→旧，最多 24 条，每条带评价数）；可按人（uid）和/或精确日期过滤，选日期可查任意历史。 */
export async function getPublicFeed(days = 30, uid?: string, date?: string): Promise<FeedItem[]> {
  // 离线模式：动态就是自己本机的记录流
  if (localModeEnabled()) {
    const since = Date.now() - days * 86_400_000;
    const list = (await allEntries())
      .filter((e) => e.time >= since && (!date || e.date === date))
      .sort((a, b) => b.time - a.time)
      .slice(0, 24);
    return Promise.all(
      list.map(async ({ photo, photos, ...e }) => ({
        uid: "local",
        nickname: "我",
        avatar: null,
        entryId: e.id,
        title: e.title,
        mealType: e.mealType,
        time: e.time,
        photo: photo ? await photoDataUrl(photo) : null,
        photos: photos ? await Promise.all(photos.map((p) => photoDataUrl(p))) : [],
        notes: e.notes ?? "",
        itemNames: e.items.map((i) => i?.name ?? "").filter(Boolean),
        dateKey: e.date,
        commentCount: 0,
      })),
    );
  }
  const res = await authedFetch(`/v1/rdb/rest/rpc/get_public_feed`, {
    method: "POST",
    body: JSON.stringify({
      p_days: days,
      ...(uid ? { p_uid: uid } : {}),
      ...(date ? { p_date: date } : {}),
    }),
  });
  if (!res.ok) throw new Error(`动态加载失败（HTTP ${res.status}）`);
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return (rows ?? []).map((r) => ({
    uid: String(r.uid ?? ""),
    nickname: (r.nickname as string) ?? "",
    avatar: (r.avatar as string) ?? null,
    entryId: String(r.entry_id ?? ""),
    title: (r.title as string) ?? "",
    mealType: (r.meal_type as string) ?? "snack",
    time: Number(r.entry_time ?? 0),
    photo: (r.photo as string) ?? null,
    photos: Array.isArray(r.photos) ? (r.photos as string[]) : [],
    notes: (r.notes as string) ?? "",
    itemNames: Array.isArray(r.items)
      ? (r.items as Array<{ name?: string }>).map((i) => i?.name ?? "").filter(Boolean)
      : [],
    dateKey: (r.date_key as string) ?? "",
    commentCount: Number(r.comment_count ?? 0),
  }));
}
