/**
 * The app's data in React: meals, profile and goals, loaded from IndexedDB, and
 * the sync with GitHub when one is set up.
 */
import type { LlmSettings } from "llm-connect";
import { useLlmSettings } from "llm-connect/react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { llm, loadLlmSettings, savedSettings } from "../ai/settings";
import { getStoredAvatar, setStoredAvatar } from "../cloud/avatar";
import * as tcb from "../cloud/tcb";
import * as db from "../data/db";
import {
  DEFAULT_GOALS,
  DEFAULT_PROFILE,
  type Entry,
  type Goals,
  type Profile,
} from "../data/model";
import { type SyncConfig, merge, syncRepo } from "../data/sync";

export interface SyncStatus {
  /** Where the data goes, without the token; null when sync is off. */
  target: { repo: string; path: string } | null;
  syncing: boolean;
  error: string | null;
  lastSync: number | null;
}

export interface CloudStatus {
  user: { uid: string; username: string } | null;
  /** 跳过登录的本地模式：记录只存本机，不上云；之后登录会自动合并上传。 */
  localMode: boolean;
  syncing: boolean;
  error: string | null;
  lastSync: number | null;
}

const NO_SYNC: SyncStatus = { target: null, syncing: false, error: null, lastSync: null };
const NO_CLOUD: CloudStatus = {
  user: null,
  localMode: false,
  syncing: false,
  error: null,
  lastSync: null,
};

/** 本机 IndexedDB 现在属于哪个账号：换账号登录时据此清空本地数据，防止串号。 */
const DATA_OWNER_KEY = "cloud-data-owner";

/** How long after a change the sync waits for the next one. */
const SYNC_DELAY = 2000;

interface AppState {
  ready: boolean;
  entries: Entry[];
  profile: Profile;
  goals: Goals;
  /** The saved AI settings, when they can call a model. */
  settings: LlmSettings | null;
  sync: SyncStatus;
  /** 云端账号（CloudBase）：登录后数据自动上云，按账号隔离。 */
  cloud: CloudStatus;
  /** Goes up each time a sync rewrites the data, for views that read it themselves. */
  revision: number;
  saveEntry(entry: Entry): Promise<void>;
  removeEntry(id: string): Promise<void>;
  saveProfile(profile: Profile, goals: Goals): Promise<void>;
  resetAll(): Promise<void>;
  /** Syncs once with this repository and keeps it if that works. */
  connectSync(config: SyncConfig): Promise<boolean>;
  disconnectSync(): Promise<void>;
  syncNow(): Promise<boolean>;
  cloudSignIn(username: string, password: string): Promise<boolean>;
  cloudSignOut(): Promise<void>;
  cloudSyncNow(): Promise<boolean>;
  /** 跳过登录：进入仅本地记录模式（不上云，之后登录会自动合并上传）。 */
  cloudUseLocal(): void;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [profile, setProfile] = useState<Profile>(DEFAULT_PROFILE);
  const [goals, setGoals] = useState<Goals>(DEFAULT_GOALS);
  const [sync, setSync] = useState<SyncStatus>(NO_SYNC);
  // 同步读取本地登录态，作为初始值：已登录或选择过“跳过登录”的直接进入，否则由 App 渲染登录页
  const [cloud, setCloud] = useState<CloudStatus>(() => {
    const user = tcb.cloudUser();
    return { ...NO_CLOUD, user, localMode: !user && tcb.localModeEnabled() };
  });
  const [revision, setRevision] = useState(0);
  const syncConfig = useRef<SyncConfig | null>(null);
  const running = useRef<Promise<boolean> | null>(null);
  const again = useRef(false);
  const cloudRunning = useRef<Promise<boolean> | null>(null);
  const llmState = useLlmSettings(llm);

  const reload = useCallback(async () => {
    const [list, s] = await Promise.all([db.allEntries(), db.loadSettings()]);
    setEntries(list);
    setProfile(s.profile);
    setGoals(s.goals);
  }, []);

  const syncNow = useCallback((): Promise<boolean> => {
    const config = syncConfig.current;
    if (!config) return Promise.resolve(false);
    if (running.current) {
      // A change during a sync: one more round once it is done.
      again.current = true;
      return running.current;
    }
    const run = async () => {
      setSync((s) => ({ ...s, syncing: true, error: null }));
      try {
        do {
          again.current = false;
          const merged = await syncRepo(config, await db.exportSnapshot());
          if (syncConfig.current !== config) return false;
          await db.applySnapshot(merged);
        } while (again.current);
        const now = Date.now();
        const kept = await db.saveSync(config, now);
        await reload();
        setRevision((r) => r + 1);
        setSync({
          target: config,
          syncing: false,
          error: kept ? null : db.STORED_FOR_PAGE,
          lastSync: now,
        });
        return true;
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        setSync((s) => ({ ...s, syncing: false, error }));
        return false;
      } finally {
        running.current = null;
      }
    };
    running.current = run();
    return running.current;
  }, [reload]);

  const cloudSyncNow = useCallback(async (): Promise<boolean> => {
    if (cloudRunning.current) return cloudRunning.current;
    const run = async () => {
      setCloud((c) => ({ ...c, syncing: true, error: null }));
      try {
        const user = await tcb.cloudUser();
        if (!user) {
          setCloud(NO_CLOUD);
          return false;
        }
        const local = await db.exportSnapshot();
        const { snapshot: remote, avatar: remoteAvatar } = await tcb.pullSnapshot(user.uid);
        // 远端为空或不是有效快照（损坏的行）：只上传本地；否则双向合并
        const usable = !!remote && Array.isArray(remote.entries);
        const merged = usable ? merge(local, remote) : local;
        if (usable) await db.applySnapshot(merged);
        if (remoteAvatar) setStoredAvatar(remoteAvatar);
        await tcb.pushSnapshot(user.uid, merged, getStoredAvatar());
        await tcb.pushSnapshot(user.uid, merged);
        await reload();
        setRevision((r) => r + 1);
        setCloud({ user, syncing: false, error: null, lastSync: Date.now() });
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setCloud({ user: tcb.cloudUser(), syncing: false, error: message, lastSync: null });
        return false;
      } finally {
        cloudRunning.current = null;
      }
    };
    cloudRunning.current = run();
    return cloudRunning.current;
  }, [reload]);

  const cloudSignIn = useCallback(
    async (username: string, password: string): Promise<boolean> => {
      setCloud((c) => ({ ...c, syncing: true, error: null }));
      try {
        const user = await tcb.cloudSignIn(username, password);
        tcb.setLocalMode(false);
        // 头像缓存是按浏览器存的，换账号先清掉，让头像严格跟账号走
        setStoredAvatar(null);
        // 本机记录同样按浏览器存：换账号登录先清空本地库，
        // 否则上一个账号的记录会被当成"本地数据"合并进新账号（串号）
        const prevOwner = localStorage.getItem(DATA_OWNER_KEY);
        if (prevOwner && prevOwner !== user.uid) {
          await db.clearAll();
          syncConfig.current = null;
          setSync(NO_SYNC);
        }
        localStorage.setItem(DATA_OWNER_KEY, user.uid);
        setCloud({ user, syncing: false, error: null, lastSync: null });
        await cloudSyncNow();
        // 登录后把昵称同步进自己的行，群友名单里显示的是昵称
        try {
          const me = await tcb.fetchMe();
          if (me?.nickname) await tcb.saveNicknameColumn(user.uid, me.nickname);
        } catch {
          // 同步昵称失败不影响登录
        }
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setCloud((c) => ({ ...c, syncing: false, error: message }));
        return false;
      }
    },
    [cloudSyncNow],
  );

  const cloudSignOut = useCallback(async () => {
    await tcb.cloudSignOut();
    tcb.setLocalMode(false);
    setStoredAvatar(null);
    setCloud(NO_CLOUD);
  }, []);

  const cloudUseLocal = useCallback(() => {
    tcb.setLocalMode(true);
    setCloud({ ...NO_CLOUD, localMode: true });
  }, []);

  useEffect(() => {
    Promise.all([reload(), db.loadSync(), loadLlmSettings()])
      .then(async ([, saved]) => {
        if (!saved) return;
        syncConfig.current = saved.config;
        setSync({ ...NO_SYNC, target: saved.config, lastSync: saved.lastSync });
        void syncNow();
      })
      .catch((err) => console.error("calorie-ai-tracker: could not load data", err))
      .finally(async () => {
        // 云端账号登录时：开机先合并云端数据，再走自动上云
        try {
          const user = await tcb.cloudUser();
          setCloud({ ...NO_CLOUD, user, localMode: !user && tcb.localModeEnabled() });
          if (user) await cloudSyncNow();
        } catch (err) {
          console.error("calorie-ai-tracker: cloud boot sync failed", err);
        }
        setReady(true);
      });
  }, [reload, syncNow, cloudSyncNow]);

  // Sync shortly after each change, and when the app comes back to the foreground.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cloudTimer: ReturnType<typeof setTimeout> | undefined;
    const off = db.onChange(() => {
      // 云端同步写库触发的变更不回环触发上云
      if (cloudRunning.current) return;
      clearTimeout(timer);
      timer = setTimeout(() => void syncNow(), SYNC_DELAY);
      if (cloud.user) {
        clearTimeout(cloudTimer);
        cloudTimer = setTimeout(() => void cloudSyncNow(), SYNC_DELAY);
      }
    });
    const visible = () => {
      if (document.visibilityState !== "visible") return;
      void syncNow();
      if (cloud.user) void cloudSyncNow();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      off();
      clearTimeout(timer);
      clearTimeout(cloudTimer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [syncNow, cloudSyncNow, cloud.user]);

  const connectSync = useCallback(
    async (config: SyncConfig) => {
      const previous = syncConfig.current;
      syncConfig.current = config;
      setSync({ ...NO_SYNC, target: config });
      const ok = await syncNow();
      if (!ok) {
        syncConfig.current = previous;
        setSync((s) => ({ ...s, target: previous }));
      }
      return ok;
    },
    [syncNow],
  );

  const disconnectSync = useCallback(async () => {
    syncConfig.current = null;
    await db.clearSync();
    setSync(NO_SYNC);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-read when the store saves
  const settings = useMemo(() => savedSettings(), [llmState.saved]);

  const saveEntry = useCallback(async (entry: Entry) => {
    const saved = { ...entry, updated: Date.now() };
    await db.putEntry(saved);
    setEntries((list) =>
      [...list.filter((e) => e.id !== entry.id), saved].sort((a, b) => a.time - b.time),
    );
  }, []);

  const removeEntry = useCallback(async (id: string) => {
    await db.deleteEntry(id);
    setEntries((list) => list.filter((e) => e.id !== id));
  }, []);

  const saveProfile = useCallback(async (p: Profile, g: Goals) => {
    await db.saveSettings({ profile: p, goals: g });
    setProfile(p);
    setGoals(g);
  }, []);

  const resetAll = useCallback(async () => {
    syncConfig.current = null;
    await db.clearAll();
    setSync(NO_SYNC);
    setEntries([]);
    setProfile(DEFAULT_PROFILE);
    setGoals(DEFAULT_GOALS);
  }, []);

  const value = useMemo(
    () => ({
      ready,
      entries,
      profile,
      goals,
      settings,
      sync,
      cloud,
      revision,
      saveEntry,
      removeEntry,
      saveProfile,
      resetAll,
      connectSync,
      disconnectSync,
      syncNow,
      cloudSignIn,
      cloudSignOut,
      cloudSyncNow,
      cloudUseLocal,
    }),
    [
      ready,
      entries,
      profile,
      goals,
      settings,
      sync,
      cloud,
      revision,
      saveEntry,
      removeEntry,
      saveProfile,
      resetAll,
      connectSync,
      disconnectSync,
      syncNow,
      cloudSignIn,
      cloudSignOut,
      cloudSyncNow,
      cloudUseLocal,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppProvider");
  return v;
}
