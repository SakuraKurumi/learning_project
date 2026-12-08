/** 个人资料弹窗：头像更换、昵称修改、邮箱绑定（登录用户自助）。 */
import { useEffect, useState } from "react";
import {
  fileToAvatarDataUrl,
  getStoredAvatar,
  onAvatarChange,
  setStoredAvatar,
} from "../cloud/avatar";
import * as tcb from "../cloud/tcb";
import { Button, Icon, Notice } from "./kit";
import { useApp } from "./state";

/** 脱敏显示邮箱：abc***@qq.com。 */
function maskEmail(value: string): string {
  const at = value.lastIndexOf("@");
  if (at <= 0) return value;
  return `${value.slice(0, Math.min(3, at))}***${value.slice(at)}`;
}

export function ProfileModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { cloud } = useApp();
  const uid = cloud.user?.uid;
  const [nickname, setNickname] = useState("");
  const [avatar, setAvatar] = useState<string | null>(() => getStoredAvatar());
  const [isPublic, setIsPublic] = useState(true);
  const [nickSaved, setNickSaved] = useState(false);
  const [nickError, setNickError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdCode, setPwdCode] = useState("");
  const [pwdNew, setPwdNew] = useState("");
  const [pwdNew2, setPwdNew2] = useState("");
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [pwdShow, setPwdShow] = useState(false);
  const [pwdShow2, setPwdShow2] = useState(false);
  // 邮箱绑定：loading=读取中 / bound=已绑定 / none=未绑定 / error=读取失败
  const [emailState, setEmailState] = useState<"loading" | "bound" | "none" | "error">("loading");
  const [email, setEmail] = useState("");
  const [bindEmailInput, setBindEmailInput] = useState("");
  const [bindCode, setBindCode] = useState("");
  const [bindPwd, setBindPwd] = useState("");
  const [bindPwdShow, setBindPwdShow] = useState(false);
  const [bindBusy, setBindBusy] = useState<"send" | "bind" | null>(null);
  const [bindMsg, setBindMsg] = useState<{ tone: "info" | "error" | "warn"; text: string } | null>(
    null,
  );
  const [resendIn, setResendIn] = useState(0);
  const [verificationId, setVerificationId] = useState<string | null>(null);
  // 验证码只能校验成功一次：校验通过后把凭证记在这里，密码输错重试时不必重新发验证码
  const [verificationToken, setVerificationToken] = useState<string | null>(null);

  // 发送验证码后的 60 秒重发倒计时
  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  // 打开时：拉取服务端昵称 + 邮箱 + 本机头像 + 公开状态
  useEffect(() => {
    if (!open || !uid) return;
    setAvatar(getStoredAvatar());
    const off = onAvatarChange(() => setAvatar(getStoredAvatar()));
    setBindMsg(null);
    setVerificationId(null);
    setVerificationToken(null);
    setResendIn(0);
    setBindPwd("");
    setEmailState("loading");
    tcb
      .fetchMe()
      .then((me) => {
        // 同一次请求读昵称和邮箱：有邮箱=已绑定，没有=可绑定，读不到=显示重试
        setNickname(me?.nickname || cloud.user?.username || "");
        setEmail(me?.email ?? "");
        setEmailState(me ? (me.email ? "bound" : "none") : "error");
      })
      .catch(() => {
        setNickname(cloud.user?.username ?? "");
        setEmailState("error");
      });
    tcb
      .fetchMyVisibility(uid)
      .then((v) => setIsPublic(v.isPublic))
      .catch(() => {});
    return off;
    // biome-ignore 忽略：仅在弹窗打开/账号变化时拉取
  }, [open, uid]);

  async function saveNickname() {
    if (busy || !nickname.trim() || !uid) return;
    setBusy(true);
    setNickError(null);
    try {
      await tcb.updateNickname(nickname.trim());
      // 昵称同步进公开名单，让群友看到的是昵称而不是一串 ID
      await tcb.setVisibility(uid, isPublic, nickname.trim());
      setNickSaved(true);
      setTimeout(() => setNickSaved(false), 2000);
    } catch (err) {
      setNickError(err instanceof Error ? err.message : "昵称修改失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  async function togglePublic() {
    if (!uid) return;
    const next = !isPublic;
    setIsPublic(next);
    try {
      await tcb.setVisibility(uid, next, nickname || undefined);
    } catch (err) {
      setIsPublic(!next);
      setNickError(err instanceof Error ? err.message : "保存失败，请稍后重试。");
    }
  }

  async function changeAvatar(file: File | undefined) {
    if (!file || !uid) return;
    setBusy(true);
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      setStoredAvatar(dataUrl);
      await tcb.saveAvatarColumn(uid, dataUrl);
    } finally {
      setBusy(false);
    }
  }

  /** 发送改密验证码到绑定的邮箱。 */
  async function sendCode() {
    if (pwdBusy) return;
    setPwdBusy(true);
    setPwdMsg(null);
    try {
      await tcb.sendPasswordCode();
      setPwdMsg({ tone: "info", text: "验证码已发送到绑定的邮箱，5 分钟内有效。" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPwdMsg({
        tone: "error",
        text:
          msg.includes("绑定") || msg.includes("email") || msg.includes("phone")
            ? "该账号还没有绑定邮箱，请先在上方的「邮箱」处绑定。"
            : msg.includes("未登录") || msg.includes("过期")
              ? "登录状态已失效：请先退出登录，再重新登录后回来修改密码。"
              : msg,
      });
    } finally {
      setPwdBusy(false);
    }
  }

  /** 验证码 + 新密码提交改密。 */
  async function submitPassword() {
    if (pwdBusy) return;
    if (!pwdCode.trim()) {
      setPwdMsg({ tone: "error", text: "请先输入邮箱收到的验证码。" });
      return;
    }
    if (pwdNew.length < 8) {
      setPwdMsg({
        tone: "error",
        text: "新密码至少 8 位，需包含大小写字母、数字和特殊字符（如 Aisong@2026 的样式）。",
      });
      return;
    }
    if (pwdNew !== pwdNew2) {
      setPwdMsg({
        tone: "error",
        text: "两次输入的新密码不一致：请清空第三个框，用眼睛确认后重新输入一遍。",
      });
      return;
    }
    setPwdBusy(true);
    setPwdMsg(null);
    try {
      await tcb.updatePasswordWithCode(pwdCode.trim(), pwdNew);
      setPwdMsg({
        tone: "info",
        text: "密码已修改成功，请牢记新密码。其他已登录的设备需要用新密码重新登录。",
      });
      setPwdOpen(false);
      setPwdCode("");
      setPwdNew("");
      setPwdNew2("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPwdMsg({
        tone: "error",
        text: /code|验证码/i.test(msg)
          ? `验证码不正确或已过期（5 分钟有效），请重新发送。`
          : `密码修改失败：${msg}`,
      });
    } finally {
      setPwdBusy(false);
    }
  }

  /** 重新读取邮箱绑定状态（读取失败时的「重试」）。 */
  function readEmail() {
    setEmailState("loading");
    tcb
      .fetchMe()
      .then((me) => {
        setEmail(me?.email ?? "");
        setEmailState(me ? (me.email ? "bound" : "none") : "error");
      })
      .catch(() => setEmailState("error"));
  }

  /** 给填写的邮箱发验证码。 */
  async function sendBindCode() {
    if (bindBusy) return;
    const target = bindEmailInput.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) {
      setBindMsg({ tone: "error", text: "请先填写正确的邮箱地址。" });
      return;
    }
    if (resendIn > 0) {
      setBindMsg({ tone: "warn", text: `同一个邮箱 ${resendIn} 秒后才能重新发送，请稍等。` });
      return;
    }
    setBindBusy("send");
    setBindMsg(null);
    try {
      const res = await tcb.sendEmailBindCode(target);
      setVerificationId(res.verificationId);
      setVerificationToken(null);
      setBindCode("");
      setResendIn(60);
      setBindMsg({ tone: "info", text: `验证码已发送到 ${target}，10 分钟内有效。` });
    } catch (err) {
      setBindMsg({
        tone: "error",
        text: err instanceof Error ? err.message : "验证码发送失败，请稍后重试。",
      });
    } finally {
      setBindBusy(null);
    }
  }

  /** 验证码 + 登录密码 → 绑定邮箱。 */
  async function submitBind() {
    if (bindBusy) return;
    if (!verificationId) {
      setBindMsg({ tone: "error", text: "请先点「发送验证码」。" });
      return;
    }
    if (bindCode.length !== 6) {
      setBindMsg({ tone: "error", text: "请输入邮箱收到的 6 位验证码。" });
      return;
    }
    if (!bindPwd) {
      setBindMsg({ tone: "error", text: "请输入登录密码，用来确认是你本人。" });
      return;
    }
    setBindBusy("bind");
    setBindMsg(null);
    try {
      const token = verificationToken ?? (await tcb.verifyEmailBindCode(verificationId, bindCode));
      setVerificationToken(token);
      await tcb.bindMyEmail(bindEmailInput.trim(), bindPwd, token);
      setEmail(bindEmailInput.trim());
      setEmailState("bound");
      setBindCode("");
      setBindPwd("");
      setBindMsg({ tone: "info", text: "邮箱绑定成功。" });
    } catch (err) {
      const text = err instanceof Error ? err.message : "绑定失败，请稍后重试。";
      if (text === tcb.EMAIL_CODE_EXPIRED) setVerificationToken(null);
      setBindMsg({ tone: "error", text });
    } finally {
      setBindBusy(null);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-6" onClick={onClose}>
      <div
        className="card grid max-h-[calc(100dvh-3rem)] w-full max-w-sm gap-3 overflow-y-auto p-5"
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
        <div className="flex items-center justify-between gap-3 rounded-xl bg-stone-100 px-3 py-2 dark:bg-stone-800">
          <div className="min-w-0">
            <div className="text-sm font-medium">公开我的饮食记录</div>
            <div className="text-xs text-stone-500 dark:text-stone-400">
              公开后你的每餐和运动打卡会自动出现在群友的「动态」页和「群友」页（不含 AI 教练聊天）
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={isPublic}
            aria-label="公开我的饮食记录"
            onClick={() => void togglePublic()}
            className={`relative h-6 w-11 shrink-0 rounded-full transition ${isPublic ? "bg-brand-600" : "bg-stone-300 dark:bg-stone-600"}`}
          >
            <span
              className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${isPublic ? "left-[22px]" : "left-0.5"}`}
            />
          </button>
        </div>
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="secondary"
            busy={busy}
            disabled={!nickname.trim()}
            onClick={() => void saveNickname()}
          >
            {nickSaved ? "已保存 ✓" : "保存昵称"}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
        </div>
        {nickSaved ? <Notice>昵称已更新。</Notice> : null}
        {nickError ? <Notice tone="error">{nickError}</Notice> : null}
        <div className="grid gap-2 border-t border-stone-100 pt-3 dark:border-stone-800">
          <div className="text-sm font-medium">邮箱</div>
          {emailState === "loading" ? (
            <p className="text-xs text-stone-400">正在读取…</p>
          ) : emailState === "error" ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-400">
              <span>邮箱状态读取失败</span>
              <button
                type="button"
                onClick={readEmail}
                className="font-medium text-brand-700 hover:underline dark:text-brand-400"
              >
                重试
              </button>
            </div>
          ) : emailState === "bound" ? (
            <>
              <p className="text-sm">已绑定 {maskEmail(email)}</p>
              <p className="text-xs text-stone-400">
                修改密码的验证码会发到这个邮箱；绑定后不能更换。
              </p>
            </>
          ) : (
            <>
              <p className="text-xs text-stone-400">
                绑定后可以用邮箱验证码修改密码。邮箱绑定后不能更换，请确认填写正确。
              </p>
              <input
                className="input"
                type="email"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="你的邮箱"
                value={bindEmailInput}
                onChange={(e) => {
                  setBindEmailInput(e.target.value);
                  // 换了邮箱地址，之前发的验证码就不能再用
                  setVerificationId(null);
                  setVerificationToken(null);
                  setBindMsg(null);
                }}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  busy={bindBusy === "send"}
                  onClick={() => void sendBindCode()}
                >
                  {resendIn > 0
                    ? `${resendIn} 秒后重发`
                    : verificationId
                      ? "重新发送验证码"
                      : "发送验证码"}
                </Button>
                <span className="text-xs text-stone-400">发送到上面填写的邮箱</span>
              </div>
              <input
                className="input"
                inputMode="numeric"
                placeholder="邮箱收到的 6 位验证码"
                value={bindCode}
                onChange={(e) => setBindCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              />
              <div className="relative">
                <input
                  className="input pr-10"
                  type={bindPwdShow ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="登录密码（确认是你本人）"
                  value={bindPwd}
                  onChange={(e) => setBindPwd(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setBindPwdShow(!bindPwdShow)}
                  aria-label={bindPwdShow ? "隐藏登录密码" : "显示登录密码"}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-stone-400 transition hover:text-stone-600 dark:hover:text-stone-200"
                >
                  <Icon name={bindPwdShow ? "eyeoff" : "eye"} className="size-4.5" />
                </button>
              </div>
              <Button busy={bindBusy === "bind"} onClick={() => void submitBind()}>
                绑定邮箱
              </Button>
            </>
          )}
          {bindMsg ? <Notice tone={bindMsg.tone}>{bindMsg.text}</Notice> : null}
        </div>
        <div className="grid gap-2 border-t border-stone-100 pt-3 dark:border-stone-800">
          <button
            type="button"
            className="self-start text-sm font-medium text-brand-700 hover:underline dark:text-brand-400"
            onClick={() => {
              setPwdOpen(!pwdOpen);
              setPwdMsg(null);
            }}
          >
            {pwdOpen ? "收起修改密码" : "修改密码"}
          </button>
          {pwdOpen ? (
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" busy={pwdBusy} onClick={() => void sendCode()}>
                  {pwdMsg?.tone === "info" && pwdMsg.text.includes("已发送")
                    ? "重新发送验证码"
                    : "发送验证码"}
                </Button>
                <span className="text-xs text-stone-400">验证码将发送到账号绑定的邮箱</span>
              </div>
              <input
                className="input"
                inputMode="numeric"
                placeholder="邮箱收到的 6 位验证码"
                value={pwdCode}
                onChange={(e) => setPwdCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              />
              <div className="relative">
                <input
                  className="input pr-10"
                  type={pwdShow ? "text" : "password"}
                  placeholder="新密码（至少 8 位，含大小写/数字/特殊字符）"
                  value={pwdNew}
                  onChange={(e) => setPwdNew(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setPwdShow(!pwdShow)}
                  aria-label={pwdShow ? "隐藏新密码" : "显示新密码"}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-stone-400 transition hover:text-stone-600 dark:hover:text-stone-200"
                >
                  <Icon name={pwdShow ? "eyeoff" : "eye"} className="size-4.5" />
                </button>
              </div>
              <div className="relative">
                <input
                  className="input pr-10"
                  type={pwdShow2 ? "text" : "password"}
                  placeholder="确认新密码"
                  value={pwdNew2}
                  onChange={(e) => setPwdNew2(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setPwdShow2(!pwdShow2)}
                  aria-label={pwdShow2 ? "隐藏确认密码" : "显示确认密码"}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-stone-400 transition hover:text-stone-600 dark:hover:text-stone-200"
                >
                  <Icon name={pwdShow2 ? "eyeoff" : "eye"} className="size-4.5" />
                </button>
              </div>
              <Button busy={pwdBusy} onClick={() => void submitPassword()}>
                确认修改密码
              </Button>
            </div>
          ) : null}
        </div>
        {pwdMsg ? <Notice tone={pwdMsg.tone}>{pwdMsg.text}</Notice> : null}
        <p className="text-xs text-stone-400">
          验证码发送到账号绑定的邮箱；还没绑定的，请先在上方「邮箱」处绑定。
        </p>
      </div>
    </div>
  );
}
