/** 背景主题：跟随系统 / 浅色 / 护眼米黄 / 护眼绿 / 深色。存 localStorage，开机脚本提前套用防白闪。 */
export const THEMES = {
  system: "跟随系统",
  light: "浅色",
  paper: "护眼米黄",
  green: "护眼绿",
  dark: "深色",
} as const;
export type Theme = keyof typeof THEMES;

const KEY = "theme";

export function getTheme(): Theme {
  const t = localStorage.getItem(KEY);
  return t && t in THEMES ? (t as Theme) : "system";
}

export function applyTheme(t: Theme) {
  localStorage.setItem(KEY, t);
  const root = document.documentElement;
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const dark = t === "dark" || (t === "system" && systemDark);
  root.classList.toggle("dark", dark);
  root.classList.toggle("theme-paper", t === "paper");
  root.classList.toggle("theme-green", t === "green");
  // 同步手机浏览器地址栏/状态栏底色
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute(
    "content",
    dark ? "#0f0f0f" : t === "paper" ? "#f3ecdd" : t === "green" ? "#e2eee1" : "#fafafaf9",
  );
}

// 「跟随系统」时，系统切换深浅色即时生效
window
  .matchMedia("(prefers-color-scheme: dark)")
  .addEventListener("change", () => {
    if (getTheme() === "system") applyTheme("system");
  });
