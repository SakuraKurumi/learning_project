/**
 * The data snapshot shared by cloud sync and the backup file: meals joined by
 * id, the latest edit of a meal wins, a deleted meal leaves a tombstone so it
 * is not brought back, and the profile with its goals goes with the latest
 * save.
 */
import type { ChatMessage, Entry, Goals, Profile } from "./model";

/** A meal as stored in the snapshot: its photos as data: URLs. */
export type SyncedEntry = Omit<Entry, "photo" | "photos"> & {
  photo?: string;
  /** 附加照片，与 Entry.photos 一一对应。 */
  photos?: string[];
};

export interface Snapshot {
  app: "calorie-ai-tracker";
  version: 1;
  entries: SyncedEntry[];
  /** Deleted meals: id → when. */
  deleted: Record<string, number>;
  /** Null until the profile is first saved. */
  settings: { profile: Profile; goals: Goals; updated: number } | null;
  chat: ChatMessage[];
  /** When the conversation was last cleared: older messages are gone. */
  chatCleared: number;
}

const stamp = (e: SyncedEntry) => e.updated ?? e.time;

/** Both sides joined. Order-independent, and merging a result again changes nothing. */
export function merge(a: Snapshot, b: Snapshot): Snapshot {
  const deleted = { ...a.deleted };
  for (const [id, time] of Object.entries(b.deleted)) {
    deleted[id] = Math.max(deleted[id] ?? 0, time);
  }

  const entries = new Map<string, SyncedEntry>();
  for (const e of [...a.entries, ...b.entries]) {
    const prev = entries.get(e.id);
    if (!prev || stamp(e) > stamp(prev)) entries.set(e.id, e);
  }

  const chatCleared = Math.max(a.chatCleared, b.chatCleared);
  const chat = new Map<string, ChatMessage>();
  for (const m of [...a.chat, ...b.chat]) if (m.time > chatCleared) chat.set(m.id, m);

  const settings =
    !a.settings || (b.settings && b.settings.updated > a.settings.updated)
      ? b.settings
      : a.settings;

  return {
    app: "calorie-ai-tracker",
    version: 1,
    entries: [...entries.values()]
      .filter((e) => (deleted[e.id] ?? -1) < stamp(e))
      .sort((x, y) => x.time - y.time || x.id.localeCompare(y.id)),
    deleted,
    settings,
    chat: [...chat.values()].sort((x, y) => x.time - y.time || x.id.localeCompare(y.id)),
    chatCleared,
  };
}

/** Base64 without the call-stack limit of spreading a large array. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
