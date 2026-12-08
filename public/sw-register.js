// 注册离线缓存（壳缓存 + 页面网络优先，策略见 sw.js）：
// 有网时页面照常拿最新版，断网时还能打开上次缓存的壳。
// 本地开发不注册：缓存会把 vite 的开发模块缓存住，热更新直接失效。
// 也必须是外部文件，原因同 theme-init.js。
if (
  "serviceWorker" in navigator &&
  location.hostname !== "localhost" &&
  location.hostname !== "127.0.0.1"
) {
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("./sw.js").catch(function () {
      // 注册失败（个别环境不支持）就不启用离线缓存，不影响正常使用
    });
  });
}
