/**
 * 大图灯箱：占一层浏览器历史，系统返回先关大图，不会直接跳出本页。
 * 详情页（某一餐 / 某一条运动）和运动页的缩略图共用。
 */
import { useEffect, useState } from "react";

export function useLightbox() {
  const [viewing, setViewing] = useState<string | null>(null);

  /** 打开大图：先加一层历史。个别环境禁止加历史层时大图照常打开，只是系统返回会直接离开本页。 */
  function open(photo: string) {
    try {
      history.pushState({ lightbox: true }, "");
    } catch {
      // 忽略
    }
    setViewing(photo);
  }
  function close() {
    setViewing(null);
    // 把灯箱那一层退掉，否则下次返回会多退一步
    if (history.state?.lightbox) history.back();
  }

  useEffect(() => {
    // 系统返回关掉灯箱时，历史层已经被退掉，这里只收界面
    const onPop = () => {
      if (!history.state?.lightbox) setViewing(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  return { viewing, open, show: setViewing, close };
}

/**
 * 把一张图存到设备：先取回字节转成本地链接再存（跨域链接直接挂 download 属性会被浏览器无视）；
 * 字节取不回来（跨域限制）就新开一页看原图，用系统自带的图片菜单保存。
 */
async function saveImage(src: string, base: string) {
  // 文件名清洗：标题里的 / : 等符号在 Windows 存盘会出错，截到 60 字防止过长
  const safe = base.replace(/[\\/:*?"<>|]/g, "-").trim().slice(0, 60) || "照片";
  let local: string | null = null;
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    local = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = local;
    a.download = `${safe}.${blob.type.split("/")[1]?.split(";")[0] || "png"}`;
    a.click();
  } catch {
    window.open(src, "_blank", "noopener");
  } finally {
    if (local) {
      const u = local;
      setTimeout(() => URL.revokeObjectURL(u), 60_000);
    }
  }
}

export function Lightbox({
  src,
  onClose,
  save,
  saveLabel,
}: {
  src: string;
  onClose: () => void;
  /** 给了 = 底部显示「保存」按钮，值是存盘文件名（不带扩展名）。 */
  save?: string | undefined;
  /** 保存按钮的文字：照片用默认的「保存图片」，头像传「保存头像」。 */
  saveLabel?: string | undefined;
}) {
  return (
    <>
      <button
        type="button"
        aria-label="关闭大图"
        className="fixed inset-0 z-50 grid cursor-zoom-out place-items-center bg-stone-950/90 p-4"
        onClick={onClose}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <img src={src} alt="查看大图" className="max-h-full max-w-full rounded-xl object-contain" />
      </button>
      {/* 保存按钮和灯箱是兄弟节点（按钮里不能套按钮），盖在灯箱上面，点了不关灯箱 */}
      {save ? (
        <button
          type="button"
          className="fixed bottom-8 left-1/2 z-50 -translate-x-1/2 rounded-full bg-white px-5 py-2 text-sm font-medium text-stone-900 shadow-lg transition hover:bg-stone-100"
          onClick={() => void saveImage(src, save)}
        >
          {saveLabel ?? "保存图片"}
        </button>
      ) : null}
    </>
  );
}
