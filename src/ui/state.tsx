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
import { migrateEntryPhotos } from "../cloud/photos";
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
import { merge } from "../data/sync";

export interface CloudStatus {
  user: { uid: string; username: string } | null;
  /** 跳过登录的本地模式：记录只存本机，不上云；之后登录会自动合并上传。 */
  localMode: boolean;
  syncing: boolean;
  error: string | null;
  lastSync: number | null;
}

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
  /** 云端账号（CloudBase）：登录后数据自动上云，按账号隔离。 */
  cloud: CloudStatus;
  /** Goes up each time a sync rewrites the data, for views that read it themselves. */
  revision: number;
  saveEntry(entry: Entry): Promise<void>;
  removeEntry(id: string): Promise<void>;
  saveProfile(profile: Profile, goals: Goals): Promise<void>;
  resetAll(): Promise<void>;
  cloudSignIn(username: string, password: string): Promise<boolean>;
  /** 自助注册：邮箱验证码 + 用户名 + 密码，成功即登录（和登录走同一套启动流程）。 */
  cloudSignUp(input: {
    email: string;
    verificationId: string;
    code: string;
    username: string;
    password: string;
  }): Promise<boolean>;
  cloudSignOut(): Promise<void>;
  cloudSyncNow(): Promise<boolean>;
  /** 跳过登录：进入仅本地记录模式（不上云，之后登录会自动合并上传）。 */
  cloudUseLocal(): void;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  /** 老照片搬仓库要拿最新名单；effect 里的 entries 是旧闭包，走 ref */
  const entriesRef = useRef<Entry[]>([]);
  entriesRef.current = entries;
  /** saveEntry 在下面才声明（useCallback），搬仓库从 ref 拿最新的 */
  const saveEntryRef = useRef<(entry: Entry) => Promise<void>>(async () => {});
  const [profile, setProfile] = useState<Profile>(DEFAULT_PROFILE);
  const [goals, setGoals] = useState<Goals>(DEFAULT_GOALS);
  // 同步读取本地登录态，作为初始值：已登录或选择过“跳过登录”的直接进入，否则由 App 渲染登录页
  const [cloud, setCloud] = useState<CloudStatus>(() => {
    const user = tcb.cloudUser();
    return { ...NO_CLOUD, user, localMode: !user && tcb.localModeEnabled() };
  });
  const [revision, setRevision] = useState(0);
  const cloudRunning = useRef<Promise<boolean> | null>(null);
  /** 同步进行中本机又改了数据：这一轮上传不包含它，结束后要补传。 */
  const dirtyDuringSync = useRef(false);
  /** 连续补传的次数上限，防止意外情况下反复上云。 */
  const followUps = useRef(0);
  const llmState = useLlmSettings(llm);

  const reload = useCallback(async () => {
    const [list, s] = await Promise.all([db.allEntries(), db.loadSettings()]);
    setEntries(list);
    setProfile(s.profile);
    setGoals(s.goals);
  }, []);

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
        await reload();
        setRevision((r) => r + 1);
        setCloud({ user, localMode: false, syncing: false, error: null, lastSync: Date.now() });
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setCloud({
          user: tcb.cloudUser(),
          localMode: false,
          syncing: false,
          error: message,
          lastSync: null,
        });
        return false;
      } finally {
        cloudRunning.current = null;
        // 同步进行中又改了数据：结束后补传一轮
        if (dirtyDuringSync.current && followUps.current < 3) {
          dirtyDuringSync.current = false;
          followUps.current += 1;
          setTimeout(() => void cloudSyncNow(), SYNC_DELAY);
        }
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
        }
        localStorage.setItem(DATA_OWNER_KEY, user.uid);
        setCloud({ user, localMode: false, syncing: false, error: null, lastSync: null });
        await cloudSyncNow();
        // 换设备首次登录也要搬老照片（等一拍，刚合并的记录还在入状态的路上）
        setTimeout(() => {
          void migrateEntryPhotos(user.uid, () => db.allEntries(), (e) => saveEntryRef.current(e));
        }, 1500);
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

  const cloudSignUp = useCallback(
    async (input: {
      email: string;
      verificationId: string;
      code: string;
      username: string;
      password: string;
    }): Promise<boolean> => {
      setCloud((c) => ({ ...c, syncing: true, error: null }));
      try {
        const user = await tcb.signUpWithEmail(input);
        tcb.setLocalMode(false);
        // 注册即登录：收尾和 cloudSignIn 完全同一套（换账号隔离本地库、记数据归属、立即同步、后台搬老照片）
        setStoredAvatar(null);
        const prevOwner = localStorage.getItem(DATA_OWNER_KEY);
        if (prevOwner && prevOwner !== user.uid) {
          await db.clearAll();
        }
        localStorage.setItem(DATA_OWNER_KEY, user.uid);
        setCloud({ user, localMode: false, syncing: false, error: null, lastSync: null });
        await cloudSyncNow();
        setTimeout(() => {
          void migrateEntryPhotos(user.uid, () => db.allEntries(), (e) => saveEntryRef.current(e));
        }, 1500);
        // 新账号昵称默认就是用户名（之后个人资料里可改），写进自己的行让群友名单显示
        try {
          await tcb.updateNickname(user.username);
        } catch {
          // 昵称设置失败不影响注册
        }
        try {
          await tcb.saveNicknameColumn(user.uid, user.username);
        } catch {
          // 同上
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
    // 首屏不等云端：本机数据一读出来就显示；账号、AI 设置和云同步在后台接上
    (async () => {
      try {
        await reload();
      } catch (err) {
        console.error("calorie-ai-tracker: could not load data", err);
      } finally {
        setReady(true);
      }
    })();
    (async () => {
      void loadLlmSettings();
      const user = tcb.cloudUser();
      setCloud({ ...NO_CLOUD, user, localMode: !user && tcb.localModeEnabled() });
      // 登录用户：开机合并云端数据，合并完界面自动更新
      if (user) {
        await cloudSyncNow();
        // 老照片搬进照片仓库（后台跑；断网传不动就下次开机再试）。
        // 稍等一拍：刚合并完的记录还在入状态的路上，立即跑会拿不到名单
        setTimeout(() => {
          void migrateEntryPhotos(user.uid, () => db.allEntries(), (e) => saveEntryRef.current(e));
        }, 1500);
      }
    })();
  }, [reload, cloudSyncNow]);

  // Sync shortly after each change, and when the app comes back to the foreground.
  useEffect(() => {
    let cloudTimer: ReturnType<typeof setTimeout> | undefined;
    const off = db.onChange(() => {
      // 同步进行中的变更不会触发新一轮上传；记下来，等这一轮结束后补传
      if (cloudRunning.current) {
        dirtyDuringSync.current = true;
        return;
      }
      followUps.current = 0;
      if (cloud.user) {
        clearTimeout(cloudTimer);
        cloudTimer = setTimeout(() => void cloudSyncNow(), SYNC_DELAY);
      }
    });
    const visible = () => {
      if (document.visibilityState !== "visible") return;
      if (cloud.user) void cloudSyncNow();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      off();
      clearTimeout(cloudTimer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [cloudSyncNow, cloud.user]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-read when the store saves
  const settings = useMemo(() => savedSettings(), [llmState.saved]);

  const saveEntry = useCallback(async (entry: Entry) => {
    const saved = { ...entry, updated: Date.now() };
    await db.putEntry(saved);
    setEntries((list) =>
      [...list.filter((e) => e.id !== entry.id), saved].sort((a, b) => a.time - b.time),
    );
  }, []);

  saveEntryRef.current = saveEntry;

  const removeEntry = useCallback(async (id: string) => {
    try {
      await db.deleteEntry(id);
    } catch {
      // 本机数据库出了问题：换成人话，确认面板里显示的就是这一句
      throw new Error("没有删掉，请再试一次。");
    }
    setEntries((list) => list.filter((e) => e.id !== id));
  }, []);

  const saveProfile = useCallback(async (p: Profile, g: Goals) => {
    await db.saveSettings({ profile: p, goals: g });
    setProfile(p);
    setGoals(g);
  }, []);

  const resetAll = useCallback(async () => {
    await db.clearAll();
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
      cloud,
      revision,
      saveEntry,
      removeEntry,
      saveProfile,
      resetAll,
      cloudSignIn,
      cloudSignUp,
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
      cloud,
      revision,
      saveEntry,
      removeEntry,
      saveProfile,
      resetAll,
      cloudSignIn,
      cloudSignUp,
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
