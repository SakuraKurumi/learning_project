// 渲染前套用已保存的主题（localStorage.theme：system/light/paper/green/dark），防白闪。
// 必须是外部文件：打包版本的安全策略只放行外部脚本，写在页面里的内联脚本不会执行——
// 之前选了深色一刷新就变回浅色，就是这段被安全策略挡住没跑（2026-12-08 修）。
(function () {
  try {
    var t = localStorage.getItem("theme") || "system";
    var dark =
      t === "dark" ||
      (t === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    var c = document.documentElement.classList;
    if (dark) c.add("dark");
    if (t === "paper") c.add("theme-paper");
    if (t === "green") c.add("theme-green");
  } catch (e) {
    // 读不了主题就按系统/浅色打开，不影响使用
  }
})();
