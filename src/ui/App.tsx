/** The shell: header, navigation (a bottom bar on phones), and the current view. */
import { useEffect, useState } from "react";
import { modelLabel } from "../ai/settings";
import { fileToAvatarDataUrl, getStoredAvatar, onAvatarChange, setStoredAvatar } from "../cloud/avatar";
import * as tcb from "../cloud/tcb";
import { Coach } from "./Coach";
import { Day } from "./Day";
import { Edit } from "./Edit";
import { Goals } from "./Goals";
import { Button, Icon, type IconName, Notice, Spinner } from "./kit";
import { Log } from "./Log";
import { href, type Route, useRoute } from "./router";
import { Settings } from "./Settings";
import { useApp } from "./state";
import { Week } from "./Week";

/** 强制登录：未登录时整站只显示这一页。账号由群主在后台创建。 */
function LoginView() {
  const { cloud, cloudSignIn } = useApp();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const disabled = busy || !username.trim() || !password.trim();

  return (
    <div className="grid min-h-dvh place-items-center bg-stone-50 px-6 dark:bg-stone-950">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-2">
          <img src="./icon.svg" alt="" className="size-12 rounded-xl" />
          <span className="text-2xl font-bold tracking-tight">爱之歌·食记</span>
        </div>
        <div className="card grid gap-3 p-5">
          <p className="text-sm text-stone-500 dark:text-stone-400">
            登录后记录会自动保存到云端，换设备登录同一账号即可恢复。账号请联系群主创建。
          </p>
          <label className="grid gap-1">
            <span className="text-xs font-medium text-stone-500 dark:text-stone-400">用户名</span>
            <input
              className="input"
              placeholder="用户名"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          <label className="grid gap-1">
            <span className="text-xs font-medium text-stone-500 dark:text-stone-400">密码</span>
            <input
              className="input"
              type="password"
              placeholder="密码"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !disabled) {
                  setBusy(true);
                  void cloudSignIn(username.trim(), password).finally(() => setBusy(false));
                }
              }}
            />
          </label>
          <Button
            busy={busy}
            disabled={disabled}
            onClick={() => {
              setBusy(true);
              void cloudSignIn(username.trim(), password).finally(() => setBusy(false));
            }}
          >
            登录
          </Button>
          {cloud.error ? <Notice tone="error">{cloud.error}</Notice> : null}
        </div>
        <p className="mt-4 text-center text-xs text-stone-400">
          你的记录只属于你自己：别人看不到，数据加密隔离存储。
        </p>
      </div>
    </div>
  );
}

const NAV: { route: Route; label: string; icon: IconName; match: Route["name"][] }[] = [
  { route: { name: "day" }, label: "今天", icon: "today", match: ["day", "edit"] },
  { route: { name: "week" }, label: "本周", icon: "week", match: ["week"] },
  { route: { name: "log" }, label: "记一餐", icon: "plus", match: ["log"] },
  { route: { name: "goals" }, label: "目标", icon: "target", match: ["goals"] },
  { route: { name: "coach" }, label: "AI 教练", icon: "chat", match: ["coach"] },
];

function View({ route }: { route: Route }) {
  switch (route.name) {
    case "log":
      return <Log key={route.date ?? "today"} date={route.date} />;
    case "edit":
      return <Edit key={route.id} id={route.id} />;
    case "week":
      return <Week date={route.date} />;
    case "goals":
      return <Goals />;
    case "coach":
      return <Coach ask={route.ask} />;
    case "settings":
      return <Settings />;
    default:
      return <Day date={route.date} />;
  }
}

export function App() {
  const route = useRoute();
  const { ready, settings, cloud } = useApp();
  const uid = cloud.user?.uid;
  const [profileOpen, setProfileOpen] = useState(false);
  const [nickname, setNickname] = useState("");
  const [nickSaved, setNickSaved] = useState(false);
  const [nickBusy, setNickBusy] = useState(false);
  const [avatar, setAvatar] = useState<string | null>(() => getStoredAvatar());

  // 头像变化（本机更换或云端同步拉取）时刷新显示
  useEffect(() => onAvatarChange(() => setAvatar(getStoredAvatar())), []);

  // 登录后拉取昵称（顶栏头像旁显示）
  useEffect(() => {
    if (!uid) return;
    tcb
      .fetchMe()
      .then((me) => setNickname(me?.nickname || cloud.user?.username || ""))
      .catch(() => setNickname(cloud.user?.username ?? ""));
    // biome-ignore 忽略：仅在账号切换时重新拉取
  }, [uid]);

  async function saveNickname() {
    if (nickBusy || !nickname.trim()) return;
    setNickBusy(true);
    try {
      await tcb.updateNickname(nickname.trim());
      setNickSaved(true);
      setTimeout(() => setNickSaved(false), 2000);
    } finally {
      setNickBusy(false);
    }
  }

  async function changeAvatar(file: File | undefined) {
    if (!file || !uid) return;
    setNickBusy(true);
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      setStoredAvatar(dataUrl);
      await tcb.saveAvatarColumn(uid, dataUrl);
    } finally {
      setNickBusy(false);
    }
  }

  // 强制登录：未登录只显示登录页（登录后数据自动上云）
  if (!cloud.user) {
    return <LoginView />;
  }

  return (
    <div className="min-h-dvh pb-24 sm:pb-8">
      <header className="sticky top-0 z-20 border-b border-stone-200/70 bg-stone-50/85 backdrop-blur dark:border-stone-800/70 dark:bg-stone-950/85">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-4 px-4">
          <a
            href={href({ name: "day" })}
            className="flex items-center gap-2 font-bold tracking-tight"
          >
            <img src="./icon.svg" alt="爱之歌·食记" className="size-7 rounded-lg" />
            <span>爱之歌·食记</span>
          </a>
          <nav className="hidden flex-1 items-center gap-1 sm:flex" aria-label="Main">
            {NAV.map((n) => (
              <a
                key={n.label}
                href={href(n.route)}
                aria-current={n.match.includes(route.name) ? "page" : undefined}
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-stone-600 transition hover:bg-stone-200/70 aria-[current=page]:bg-stone-900 aria-[current=page]:text-white dark:text-stone-300 dark:hover:bg-stone-800 dark:aria-[current=page]:bg-brand-900/70 dark:aria-[current=page]:text-brand-300"
              >
                {n.label}
              </a>
            ))}
          </nav>
          {/* 手机端：右上角只放设置按钮；账号信息移到首页欢迎区，模型设置在设置页 */}
          <a
            href={href({ name: "settings" })}
            aria-label="设置"
            title="设置"
            className="ml-auto flex size-9 items-center justify-center rounded-full text-stone-500 transition hover:bg-stone-200/70 sm:hidden dark:text-stone-400 dark:hover:bg-stone-800"
          >
            <Icon name="gear" />
          </a>
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="hidden max-w-[40%] items-center gap-1.5 rounded-full border border-stone-300 py-1 pl-1 pr-2.5 text-xs font-medium text-stone-700 transition hover:border-brand-500 sm:flex dark:border-stone-700 dark:text-stone-200"
            title="个人资料"
          >
            {avatar ? (
              <img src={avatar} alt="" className="size-6 shrink-0 rounded-full object-cover" />
            ) : (
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-600 text-[11px] font-bold text-white">
                {(nickname || cloud.user?.username || "?").trim().slice(0, 1)}
              </span>
            )}
            <span className="truncate">{nickname || cloud.user?.username}</span>
          </button>
          <a
            href={href({ name: "settings" })}
            aria-current={route.name === "settings" ? "page" : undefined}
            className="hidden max-w-[45%] items-center gap-2 rounded-full border border-stone-300 px-3 py-1 text-xs text-stone-600 transition hover:border-brand-500 sm:flex dark:border-stone-700 dark:text-stone-300"
            title="AI 设置"
          >
            <span
              className={`size-2 shrink-0 rounded-full ${settings ? "bg-brand-500" : "bg-amber-500"}`}
            />
            <span className="truncate">{settings ? modelLabel(settings) : "连接 AI 模型"}</span>
            <Icon name="gear" className="size-4 shrink-0" />
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-6">
        {ready ? (
          <View route={route} />
        ) : (
          <div className="grid place-items-center py-24 text-stone-400">
            <Spinner className="size-6" />
          </div>
        )}
      </main>

      <nav
        className="fixed inset-x-0 bottom-0 z-20 border-t border-stone-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden dark:border-stone-800 dark:bg-stone-950/95"
        aria-label="Main"
      >
        <div className="grid grid-cols-5">
          {NAV.map((n) => {
            const active = n.match.includes(route.name);
            const log = n.route.name === "log";
            return (
              <a
                key={n.label}
                href={href(n.route)}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active ? "text-brand-700 dark:text-brand-400" : "text-stone-500"}`}
              >
                {log ? (
                  <span className="-mt-5 grid size-12 place-items-center rounded-full bg-brand-700 text-white shadow-lg ring-4 ring-white dark:bg-brand-500 dark:text-stone-950 dark:ring-stone-950">
                    <Icon name="plus" className="size-6" />
                  </span>
                ) : (
                  <Icon name={n.icon} />
                )}
                {n.label}
              </a>
            );
          })}
        </div>
      </nav>

      {profileOpen ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-6"
          onClick={() => setProfileOpen(false)}
        >
          <div
            className="card w-full max-w-sm grid gap-3 p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <label className="relative cursor-pointer" title="更换头像">
                {avatar ? (
                  <img
                    src={avatar}
                    alt=""
                    className="grid size-12 place-items-center rounded-full object-cover"
                  />
                ) : (
                  <span className="grid size-12 place-items-center rounded-full bg-brand-600 text-lg font-bold text-white">
                    {(nickname || cloud.user?.username || "?").trim().slice(0, 1)}
                  </span>
                )}
                <span className="absolute inset-0 grid place-items-center rounded-full bg-black/40 text-[10px] font-medium text-white opacity-0 transition hover:opacity-100">
                  更换
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    void changeAvatar(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              <div className="min-w-0">
                <div className="font-bold">个人资料</div>
                <div className="truncate text-xs text-stone-500 dark:text-stone-400">
                  用户名：{cloud.user?.username}
                </div>
              </div>
            </div>
            <label className="grid gap-1">
              <span className="label">昵称</span>
              <input
                className="input"
                placeholder="给自己起个昵称"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
              />
            </label>
            <div className="flex items-center justify-between gap-2">
              <Button
                variant="secondary"
                busy={nickBusy}
                disabled={!nickname.trim()}
                onClick={() => void saveNickname()}
              >
                {nickSaved ? "已保存 ✓" : "保存昵称"}
              </Button>
              <Button variant="ghost" onClick={() => setProfileOpen(false)}>
                关闭
              </Button>
            </div>
            {nickSaved ? <Notice>昵称已更新。</Notice> : null}
            <p className="text-xs text-stone-400">
              修改密码需要绑定手机或邮箱进行二次验证，暂时请联系群主在后台重置。
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
