/** 个人资料弹窗：头像更换、昵称修改（登录用户自助）。 */
import { useEffect, useState } from "react";
import {
  fileToAvatarDataUrl,
  getStoredAvatar,
  onAvatarChange,
  setStoredAvatar,
} from "../cloud/avatar";
import * as tcb from "../cloud/tcb";
import { Button, Notice } from "./kit";
import { useApp } from "./state";

export function ProfileModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { cloud } = useApp();
  const uid = cloud.user?.uid;
  const [nickname, setNickname] = useState("");
  const [avatar, setAvatar] = useState<string | null>(() => getStoredAvatar());
  const [isPublic, setIsPublic] = useState(true);
  const [nickSaved, setNickSaved] = useState(false);
  const [nickError, setNickError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 打开时：拉取服务端昵称 + 本机头像 + 公开状态
  useEffect(() => {
    if (!open || !uid) return;
    setAvatar(getStoredAvatar());
    const off = onAvatarChange(() => setAvatar(getStoredAvatar()));
    tcb
      .fetchMe()
      .then((me) => setNickname(me?.nickname || cloud.user?.username || ""))
      .catch(() => setNickname(cloud.user?.username ?? ""));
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

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-6"
      onClick={onClose}
    >
      <div className="card w-full max-w-sm grid gap-3 p-5" onClick={(e) => e.stopPropagation()}>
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
              公开后你的每餐会自动出现在群友的「动态」页和「群友」页（不含 AI 教练聊天）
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
        <p className="text-xs text-stone-400">
          修改密码需要绑定手机或邮箱进行二次验证，暂时请联系群主在后台重置。
        </p>
      </div>
    </div>
  );
}
