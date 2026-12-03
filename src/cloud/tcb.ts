/**
 * 云端账号与数据同步：HTTP 网关直连（不依赖 SDK）。
 * - 登录：POST /auth/v1/signin（用户名密码，管理员在控制台创建账号）
 * - 续期：POST /auth/v1/token（grant_type=refresh_token）
 * - 数据：/v1/rdb/rest/diary_snapshots（Bearer Token + RLS 按用户隔离）
 * - Publishable Key 为公开凭据（默认拒绝：仅放行开了 RLS 的表），可安全放前端。
 */
import type { Snapshot } from "../data/sync";

const ENV_ID = "mygo-checkin-d2gt2ayisf7cb9c9d";
const GATEWAY = `https://${ENV_ID}.api.tcloudbasegateway.com`;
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

/** 带登录态的请求：自动附带 Bearer，过期自动续期并重试一次。 */
async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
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
export async function pullSnapshot(
  uid: string,
): Promise<{ snapshot: Snapshot | null; avatar: string | null }> {
  const res = await authedFetch(
    `/v1/rdb/rest/diary_snapshots?uid=eq.${encodeURIComponent(uid)}&select=uid,data,avatar,updated_at`,
  );
  if (!res.ok) throw new Error(`云端读取失败（HTTP ${res.status}）`);
  const rows = (await res.json()) as Array<{ data: Snapshot; avatar?: string }>;
  const row = rows?.[0];
  return { snapshot: row?.data ?? null, avatar: row?.avatar ?? null };
}

/** 保存头像到自己的数据行。 */
export async function saveAvatarColumn(uid: string, avatar: string): Promise<void> {
  const res = await authedFetch(
    `/v1/rdb/rest/diary_snapshots?uid=eq.${encodeURIComponent(uid)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ avatar }),
    },
  );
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

/** 获取当前用户信息（含昵称）。 */
export async function fetchMe(): Promise<{ uid: string; nickname: string } | null> {
  const res = await authedFetch(`/auth/v1/user/me`);
  if (!res.ok) return null;
  const body = (await res.json().catch(() => ({}))) as {
    uid?: string;
    user_id?: string;
    name?: string;
  };
  const uid = body?.uid || body?.user_id;
  if (!uid) return null;
  return { uid, nickname: body.name ?? "" };
}

/** 修改自己的昵称。 */
export async function updateNickname(nickname: string): Promise<void> {
  const res = await authedFetch(`/auth/v1/user/basic/edit`, {
    method: "POST",
    body: JSON.stringify({ nickname }),
  });
  if (!res.ok) throw new Error(`昵称修改失败（HTTP ${res.status}）`);
}
