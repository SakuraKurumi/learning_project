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

export function Lightbox({ src, onClose }: { src: string; onClose: () => void }) {
  return (
    <button
      type="button"
      aria-label="关闭大图"
      className="fixed inset-0 z-50 grid cursor-zoom-out place-items-center bg-stone-950/90 p-4"
      onClick={onClose}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <img src={src} alt="查看大图" className="max-h-full max-w-full rounded-xl object-contain" />
    </button>
  );
}
