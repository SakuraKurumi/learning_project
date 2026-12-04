import { describe, expect, test } from "bun:test";
import { DEFAULT_GOALS, DEFAULT_PROFILE } from "./model";
import { fromBase64, merge, type Snapshot, type SyncedEntry, toBase64 } from "./sync";

const entry = (id: string, time: number, updated?: number, title = "meal"): SyncedEntry => ({
  id,
  date: "2026-10-26",
  time,
  mealType: "lunch",
  title,
  items: [],
  source: "text",
  ...(updated ? { updated } : {}),
});

const snap = (over: Partial<Snapshot>): Snapshot => ({
  app: "calorie-ai-tracker",
  version: 1,
  entries: [],
  deleted: {},
  settings: null,
  chat: [],
  chatCleared: 0,
  ...over,
});


describe("merge", () => {
  test("joins meals by id and keeps the latest edit", () => {
    const a = snap({ entries: [entry("1", 1), entry("2", 2, 10, "old")] });
    const b = snap({ entries: [entry("2", 2, 20, "new"), entry("3", 3)] });
    const merged = merge(a, b);
    expect(merged.entries.map((e) => [e.id, e.title])).toEqual([
      ["1", "meal"],
      ["2", "new"],
      ["3", "meal"],
    ]);
    expect(merge(b, a)).toEqual(merged);
    expect(merge(merged, merged)).toEqual(merged);
  });

  test("a deleted meal stays deleted, an edit after the deletion brings it back", () => {
    const a = snap({ entries: [entry("1", 1), entry("2", 2)] });
    const b = snap({ deleted: { "1": 5, "2": 5 } });
    expect(merge(a, b).entries).toEqual([]);
    const edited = snap({ entries: [entry("2", 2, 9)] });
    expect(merge(merge(a, b), edited).entries.map((e) => e.id)).toEqual(["2"]);
  });

  test("the latest profile wins, and clearing the conversation drops older messages", () => {
    const older = { profile: DEFAULT_PROFILE, goals: DEFAULT_GOALS, updated: 1 };
    const newer = { ...older, goals: { ...DEFAULT_GOALS, kcal: 1800 }, updated: 2 };
    const msg = (id: string, time: number) => ({ id, role: "user" as const, text: id, time });
    const a = snap({ settings: older, chat: [msg("a", 1), msg("b", 10)] });
    const b = snap({ settings: newer, chatCleared: 5 });
    const merged = merge(a, b);
    expect(merged.settings?.goals.kcal).toBe(1800);
    expect(merged.chat.map((m) => m.id)).toEqual(["b"]);
    expect(merge(snap({}), a).settings).toEqual(older);
  });
});

describe("base64", () => {
  test("round-trips UTF-8 and large buffers", () => {
    const text = "Crème brûlée 🍮 ".repeat(5000);
    const bytes = new TextEncoder().encode(text);
    expect(new TextDecoder().decode(fromBase64(toBase64(bytes)))).toBe(text);
  });
});
