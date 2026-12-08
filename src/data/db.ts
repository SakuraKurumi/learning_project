/** Everything the app keeps, in this browser's IndexedDB. */
import { type DBSchema, type IDBPDatabase, openDB } from "idb";
import {
  type ChatMessage,
  DEFAULT_GOALS,
  DEFAULT_PROFILE,
  type Entry,
  type Goals,
  type LocalSport,
  type Profile,
} from "./model";
import { merge, type Snapshot, type SyncedEntry, toBase64 } from "./sync";

interface Settings {
  profile: Profile;
  goals: Goals;
  /** Epoch ms of the save, so the latest one wins when syncing. */
  updated?: number;
}

interface Meta {
  "chat-cleared": number;
}

interface Schema extends DBSchema {
  entries: { key: string; value: Entry; indexes: { date: string } };
  settings: { key: string; value: Settings };
  chat: { key: string; value: ChatMessage; indexes: { time: number } };
  /** Deleted meals: id → when, so a sync does not bring them back. */
  deleted: { key: string; value: number };
  meta: { key: keyof Meta; value: Meta[keyof Meta] };
  /** 离线模式的运动打卡（不登录时运动记录只存本机）。 */
  sport: { key: string; value: LocalSport; indexes: { date: string } };
}

const DB_NAME = "calorie-ai-tracker";

/**
 * Every page of maxgfr.github.io shares this origin's storage quota: once another site
 * has used it up (or the browser blocks site data), writes are refused. Said, not hidden.
 */
export const NOT_STORED = "Not saved: this site's storage in your browser is full or blocked.";
export const STORED_FOR_PAGE =
  "This site's storage in your browser is full or blocked: kept for this page only, gone after a reload.";
const SETTINGS_KEY = "me";

let db: Promise<IDBPDatabase<Schema>> | null = null;

function open(): Promise<IDBPDatabase<Schema>> {
  db ??= openDB<Schema>(DB_NAME, 3, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore("entries", { keyPath: "id" }).createIndex("date", "date");
        d.createObjectStore("settings");
        d.createObjectStore("chat", { keyPath: "id" }).createIndex("time", "time");
      }
      if (oldVersion < 2) {
        d.createObjectStore("deleted");
        d.createObjectStore("meta");
      }
      if (oldVersion < 3) {
        d.createObjectStore("sport", { keyPath: "id" }).createIndex("date", "dateKey");
      }
    },
  });
  return db;
}

const listeners = new Set<() => void>();

/** Called after each change made in the app (not after a sync writes). */
export function onChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed(): void {
  for (const l of listeners) l();
}

export async function allEntries(): Promise<Entry[]> {
  const list = await (await open()).getAll("entries");
  return list.sort((a, b) => a.time - b.time);
}

export async function putEntry(entry: Entry): Promise<void> {
  await (await open()).put("entries", entry);
  changed();
}

export async function deleteEntry(id: string): Promise<void> {
  const tx = (await open()).transaction(["entries", "deleted"], "readwrite");
  await Promise.all([
    tx.objectStore("entries").delete(id),
    tx.objectStore("deleted").put(Date.now(), id),
    tx.done,
  ]);
  changed();
}

/* ---------------- 离线模式的运动打卡（只存本机） ---------------- */

/** 全部本地运动打卡，按打卡时刻从近到远。 */
export async function allSport(): Promise<LocalSport[]> {
  const list = await (await open()).getAll("sport");
  return list.sort((a, b) => b.time - a.time || (a.id < b.id ? 1 : -1));
}

export async function putSport(record: LocalSport): Promise<void> {
  await (await open()).put("sport", record);
  changed();
}

export async function deleteSport(id: string): Promise<void> {
  await (await open()).delete("sport", id);
  changed();
}

export async function loadSettings(): Promise<Settings> {
  const saved = await (await open()).get("settings", SETTINGS_KEY);
  return {
    profile: { ...DEFAULT_PROFILE, ...saved?.profile },
    goals: saved?.goals ?? DEFAULT_GOALS,
  };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await (await open()).put("settings", { ...settings, updated: Date.now() }, SETTINGS_KEY);
  changed();
}

export async function chatHistory(): Promise<ChatMessage[]> {
  return (await open()).getAllFromIndex("chat", "time");
}

export async function putChat(message: ChatMessage): Promise<void> {
  await (await open()).put("chat", message);
  changed();
}

export async function clearChat(): Promise<void> {
  const tx = (await open()).transaction(["chat", "meta"], "readwrite");
  await Promise.all([
    tx.objectStore("chat").clear(),
    tx.objectStore("meta").put(Date.now(), "chat-cleared"),
    tx.done,
  ]);
  changed();
}

/** Removes every meal, the profile, the goals, the conversation and local sport check-ins. */
export async function clearAll(): Promise<void> {
  const d = await open();
  await Promise.all([
    ...(["entries", "settings", "chat", "deleted", "meta", "sport"] as const).map((s) =>
      d.clear(s),
    ),
  ]);
  // 旧版 GitHub 同步的令牌密封库已废弃，顺手清掉
  indexedDB.deleteDatabase("calorie-ai-tracker-sealed");
}

/**
 * 照片变数据链接：仓库链接原样返回；本地图（Blob，老数据/离线兜底）转 data:。
 * 导出快照和「照片没传上去就先存着」都用它。
 */
export async function photoDataUrl(photo: Blob | string): Promise<string> {
  if (typeof photo === "string") return photo;
  const bytes = new Uint8Array(await photo.arrayBuffer());
  return `data:${photo.type || "image/jpeg"};base64,${toBase64(bytes)}`;
}

/** Everything, in the form the sync file takes. */
export async function exportSnapshot(): Promise<Snapshot> {
  const d = await open();
  const [entries, settings, chat, deletedIds, deletedTimes, chatCleared] = await Promise.all([
    allEntries(),
    d.get("settings", SETTINGS_KEY),
    chatHistory(),
    d.getAllKeys("deleted"),
    d.getAll("deleted"),
    d.get("meta", "chat-cleared"),
  ]);
  const synced: SyncedEntry[] = await Promise.all(
    entries.map(async ({ photo, photos, ...e }) => ({
      ...e,
      ...(photo ? { photo: await photoDataUrl(photo) } : {}),
      ...(photos?.length ? { photos: await Promise.all(photos.map((p) => photoDataUrl(p))) } : {}),
    })),
  );
  return {
    app: "calorie-ai-tracker",
    version: 1,
    entries: synced,
    deleted: Object.fromEntries(deletedIds.map((id, i) => [id, deletedTimes[i] ?? 0])),
    settings: settings
      ? { profile: settings.profile, goals: settings.goals, updated: settings.updated ?? 0 }
      : null,
    chat,
    chatCleared: typeof chatCleared === "number" ? chatCleared : 0,
  };
}

/**
 * Keeps synced data: merged once more with what is here now, so a meal saved
 * while the sync ran is not lost. Resolves with what was written.
 */
export async function applySnapshot(snapshot: Snapshot): Promise<Snapshot> {
  const result = merge(await exportSnapshot(), snapshot);
  const stores = ["entries", "settings", "chat", "deleted", "meta"] as const;
  const tx = (await open()).transaction(stores, "readwrite");
  const entries = tx.objectStore("entries");
  const chat = tx.objectStore("chat");
  const deleted = tx.objectStore("deleted");
  const writes: Promise<unknown>[] = [entries.clear(), chat.clear(), deleted.clear()];
  // 照片值（仓库链接 / 数据链接 / 老数据的本地图）原样入库，显示和迁移都认
  for (const { photo, photos, ...e } of result.entries) {
    writes.push(
      entries.put({
        ...e,
        ...(photo ? { photo } : {}),
        ...(photos?.length ? { photos } : {}),
      }),
    );
  }
  for (const m of result.chat) writes.push(chat.put(m));
  for (const [id, time] of Object.entries(result.deleted)) writes.push(deleted.put(time, id));
  if (result.settings) writes.push(tx.objectStore("settings").put(result.settings, SETTINGS_KEY));
  writes.push(tx.objectStore("meta").put(result.chatCleared, "chat-cleared"));
  await Promise.all([...writes, tx.done]);
  return result;
}
