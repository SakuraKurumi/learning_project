/** The shell: header, navigation (a bottom bar on phones), and the current view. */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { modelLabel } from "../ai/settings";
import { getStoredAvatar, onAvatarChange } from "../cloud/avatar";
import * as tcb from "../cloud/tcb";
import { Day } from "./Day";
import { Edit } from "./Edit";
import { EntryDetail } from "./EntryDetail";
import { Feed, invalidateFeedCache } from "./Feed";
import { Goals } from "./Goals";
import { Button, Icon, type IconName, Notice, Spinner } from "./kit";
import { Log } from "./Log";
import { Peers } from "./Peers";
import { ProfileModal } from "./ProfileModal";
import { href, type Route, useRoute } from "./router";
import { Settings } from "./Settings";
import { Sport } from "./Sport";
import { SportDetail } from "./SportDetail";
import { SportSheetHost } from "./SportSheet";
import { useApp } from "./state";
import { Week } from "./Week";

/** 登录页：登录（数据上云）、自己注册新账号（邮箱验证码），或跳过登录（记录只存本机浏览器）。 */
function LoginView({ onSkip }: { onSkip?: () => void } = {}) {
  const { cloud, cloudSignIn, cloudSignUp, cloudUseLocal } = useApp();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const disabled = busy || !username.trim() || !password.trim();

  // 注册面板：邮箱 → 验证码（60 秒重发倒计时）→ 用户名 + 密码
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [regUser, setRegUser] = useState("");
  const [regPwd, setRegPwd] = useState("");
  const [verificationId, setVerificationId] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [regMsg, setRegMsg] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [resendIn]);

  async function sendCode() {
    if (busy || resendIn > 0) return;
    setBusy(true);
    setRegMsg(null);
    try {
      const res = await tcb.sendEmailBindCode(email.trim());
      setVerificationId(res.verificationId);
      setCode("");
      setResendIn(60);
      setRegMsg({ tone: "info", text: "验证码已发送，10 分钟内有效。" });
    } catch (err) {
      setRegMsg({
        tone: "error",
        text: err instanceof Error ? err.message : "验证码发送失败，请稍后重试。",
      });
    } finally {
      setBusy(false);
    }
  }

  async function submitSignUp() {
    if (busy) return;
    setRegMsg(null);
    if (!verificationId) {
      setRegMsg({ tone: "error", text: "请先点「发送验证码」。" });
      return;
    }
    if (code.trim().length !== 6) {
      setRegMsg({ tone: "error", text: "请输入邮箱收到的 6 位验证码。" });
      return;
    }
    const name = regUser.trim();
    if (name.length < 5 || name.length > 24) {
      setRegMsg({ tone: "error", text: "用户名要 5~24 个字符。" });
      return;
    }
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/.test(regPwd)) {
      setRegMsg({ tone: "error", text: "密码至少 8 位，需包含大小写字母、数字和特殊字符。" });
      return;
    }
    setBusy(true);
    try {
      await cloudSignUp({
        email: email.trim(),
        verificationId,
        code: code.trim(),
        username: name,
        password: regPwd,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-stone-50 px-6 dark:bg-stone-950">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-2">
          <img src="./icon.svg" alt="" className="size-12 rounded-xl" />
          <span className="text-2xl font-bold tracking-tight">爱之歌·食记</span>
        </div>
        {mode === "signin" ? (
          <div className="card grid gap-3 p-5">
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
            <Button
              variant="ghost"
              onClick={() => {
                setMode("signup");
                setRegMsg(null);
              }}
            >
              注册新账号
            </Button>
          </div>
        ) : (
          <div className="card grid gap-3 p-5">
            <label className="grid gap-1">
              <span className="text-xs font-medium text-stone-500 dark:text-stone-400">邮箱</span>
              <div className="flex gap-2">
                <input
                  className="input min-w-0 flex-1"
                  placeholder="邮箱"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <Button
                  variant="secondary"
                  busy={busy && resendIn === 0}
                  disabled={resendIn > 0 || !email.trim()}
                  onClick={() => void sendCode()}
                >
                  {resendIn > 0 ? `${resendIn}s` : "发送验证码"}
                </Button>
              </div>
            </label>
            <label className="grid gap-1">
              <span className="text-xs font-medium text-stone-500 dark:text-stone-400">验证码</span>
              <input
                className="input"
                placeholder="6 位数字"
                inputMode="numeric"
                maxLength={6}
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            <label className="grid gap-1">
              <span className="text-xs font-medium text-stone-500 dark:text-stone-400">用户名</span>
              <input
                className="input"
                placeholder="5~24 个字符"
                autoComplete="username"
                value={regUser}
                onChange={(e) => setRegUser(e.target.value)}
              />
            </label>
            <label className="grid gap-1">
              <span className="text-xs font-medium text-stone-500 dark:text-stone-400">密码</span>
              <input
                className="input"
                type="password"
                placeholder="至少 8 位，含大小写/数字/特殊字符"
                autoComplete="new-password"
                value={regPwd}
                onChange={(e) => setRegPwd(e.target.value)}
              />
            </label>
            <Button
              busy={busy}
              disabled={busy || !email.trim() || !code.trim() || !regUser.trim() || !regPwd}
              onClick={() => void submitSignUp()}
            >
              注册并登录
            </Button>
            {regMsg ? <Notice tone={regMsg.tone}>{regMsg.text}</Notice> : null}
            {cloud.error ? <Notice tone="error">{cloud.error}</Notice> : null}
            <Button
              variant="ghost"
              onClick={() => {
                setMode("signin");
                setRegMsg(null);
              }}
            >
              返回登录
            </Button>
          </div>
        )}
        <div className="mt-3 border-t border-stone-200 pt-4 text-center dark:border-stone-800">
          <Button
            variant="ghost"
            onClick={() => {
              cloudUseLocal();
              onSkip?.();
            }}
          >
            跳过登录，直接记录
          </Button>
          <p className="mt-2 text-xs text-stone-400">不登录时，数据只保存在本机。</p>
        </div>
      </div>
    </div>
  );
}

const NAV: { route: Route; label: string; icon: IconName; match: Route["name"][] }[] = [
  { route: { name: "day" }, label: "今天", icon: "today", match: ["day", "edit"] },
  { route: { name: "week" }, label: "本周", icon: "week", match: ["week", "coach"] },
  { route: { name: "feed" }, label: "动态", icon: "feed", match: ["feed"] },
  { route: { name: "log" }, label: "记一餐", icon: "plus", match: ["log"] },
  { route: { name: "goals" }, label: "目标", icon: "target", match: ["goals"] },
  // 底部栏原来这一格是「AI 教练」；教练功能没删，入口是「本周」页底部的按钮和 #/coach
  { route: { name: "sport" }, label: "运动", icon: "run", match: ["sport", "sportEntry"] },
  { route: { name: "peers" }, label: "群友", icon: "users", match: ["peers"] },
];

/** AI 教练页带着一整套 Markdown 渲染，按需加载：第一次进教练页才下载。 */
const Coach = lazy(() => import("./Coach").then((m) => ({ default: m.Coach })));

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
      return (
        <Suspense
          fallback={
            <div className="grid place-items-center py-24 text-stone-400">
              <Spinner className="size-6" />
            </div>
          }
        >
          <Coach ask={route.ask} />
        </Suspense>
      );
    case "peers":
      return <Peers uid={route.uid} date={route.date} />;
    case "entry":
      return <EntryDetail uid={route.uid} date={route.date} id={route.id} />;
    case "sport":
      return <Sport />;
    case "sportEntry":
      return <SportDetail uid={route.uid} date={route.date} id={route.id} />;
    case "feed":
      return <Feed />;
    case "settings":
      return <Settings />;
    default:
      return <Day date={route.date} />;
  }
}

export function App() {
  const route = useRoute();
  const { ready, settings, cloud } = useApp();
  const [profileOpen, setProfileOpen] = useState(false);
  const [avatar, setAvatar] = useState<string | null>(() => getStoredAvatar());
  const [unread, setUnread] = useState(0);
  const [loginOpen, setLoginOpen] = useState(false);
  const cloudUid = cloud.user?.uid;
  /** 上一次查到的未读评价数：变了说明别人评价了我的记录。 */
  const lastUnread = useRef<number | null>(null);

  // 群友页等处点「去登录」：直接弹全屏登录页
  useEffect(() => {
    const on = () => setLoginOpen(true);
    window.addEventListener("open-login", on);
    return () => window.removeEventListener("open-login", on);
  }, []);

  // 头像变化（本机更换或云端同步拉取）时刷新显示
  useEffect(() => onAvatarChange(() => setAvatar(getStoredAvatar())), []);

  // 收到的评价未读数：登录后每分钟查一次，看完即清零
  useEffect(() => {
    if (!cloudUid) {
      setUnread(0);
      return;
    }
    let alive = true;
    const load = () =>
      tcb
        .unreadFeedbackCount(cloudUid)
        .then((n) => {
          if (!alive) return;
          // 未读数变了（别人评价了我的记录，或撤回了一条）：让动态里的评价数也跟着更新
          if (lastUnread.current !== null && n !== lastUnread.current) invalidateFeedCache();
          lastUnread.current = n;
          setUnread(n);
        })
        .catch(() => {});
    load();
    const timer = setInterval(load, 60_000);
    const onSeen = () => {
      // 是自己看过了，不算新评价，不必刷新动态
      lastUnread.current = 0;
      setUnread(0);
    };
    window.addEventListener("diary-feedback-seen", onSeen);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("diary-feedback-seen", onSeen);
    };
  }, [cloudUid]);

  // 未登录（本地模式）也保留群友入口，点进去提示登录；运动打卡按需求文档：没登录就不显示入口
  // 离线模式保留完整导航（运动打卡走本机存储）；未登录又未开离线模式才藏「运动」
  const nav = cloud.user || cloud.localMode ? NAV : NAV.filter((n) => n.route.name !== "sport");

  // 登录门禁：未登录且未选「跳过登录」时只显示登录页（登录后数据自动上云）
  if (!cloud.user && !cloud.localMode) {
    return <LoginView />;
  }

  return (
    <div className="min-h-dvh pb-24 sm:pb-8">
      <header className="sticky top-0 z-20 border-b border-stone-200/70 bg-stone-50/85 backdrop-blur dark:border-stone-800/70 dark:bg-stone-950/85">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-4 px-4">
          <a
            href={href({ name: "day" })}
            className="flex items-center gap-2 font-bold whitespace-nowrap tracking-tight"
          >
            <img src="./icon.svg" alt="爱之歌·食记" className="size-7 rounded-lg" />
            <span className="whitespace-nowrap">爱之歌·食记</span>
          </a>
          <nav className="hidden flex-1 items-center gap-1 sm:flex" aria-label="Main">
            {nav.map((n) => (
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
          {cloud.user ? (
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
                  {(cloud.user?.username || "?").trim().slice(0, 1)}
                </span>
              )}
              <span className="truncate">{cloud.user?.username}</span>
            </button>
          ) : (
            <a
              href={href({ name: "settings" })}
              className="hidden max-w-[40%] items-center gap-1.5 rounded-full border border-stone-300 py-1 pl-1 pr-2.5 text-xs font-medium text-stone-700 transition hover:border-brand-500 sm:flex dark:border-stone-700 dark:text-stone-200"
              title="未登录：数据只保存在本机，点此去登录"
            >
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-stone-300 text-[11px] font-bold text-stone-600 dark:bg-stone-700 dark:text-stone-300">
                游
              </span>
              <span className="truncate">本地模式</span>
            </a>
          )}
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
        <div
          className="grid"
          style={{ gridTemplateColumns: `repeat(${nav.length}, minmax(0, 1fr))` }}
        >
          {nav.map((n) => {
            const active = n.match.includes(route.name);
            const log = n.route.name === "log";
            return (
              <a
                key={n.label}
                href={href(n.route)}
                aria-current={active ? "page" : undefined}
                className={`relative flex flex-col items-center gap-0.5 whitespace-nowrap py-2 text-[10px] font-medium ${active ? "text-brand-700 dark:text-brand-400" : "text-stone-500"}`}
              >
                {n.route.name === "peers" && unread > 0 ? (
                  <span className="absolute right-[30%] top-1 size-2 rounded-full bg-rose-500" />
                ) : null}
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

      {profileOpen ? <ProfileModal open onClose={() => setProfileOpen(false)} /> : null}
      {/* 运动打卡面板：从今天页或运动页的按钮打开 */}
      <SportSheetHost />
      {loginOpen && !cloud.user ? (
        <div className="fixed inset-0 z-50 overflow-auto bg-stone-50 dark:bg-stone-950">
          <LoginView onSkip={() => setLoginOpen(false)} />
        </div>
      ) : null}
    </div>
  );
}
