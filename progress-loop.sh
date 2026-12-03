#!/bin/bash
write_html() {
  G=$(du -s ~/.gradle 2>/dev/null | cut -f1)
  GB=$(awk "BEGIN{printf \"%.1f\", $G/1024}")
  APK=$(find android-pwa -name "*.apk" 2>/dev/null | head -1)
  APKSZ=$([ -n "$APK" ] && du -sh "$APK" 2>/dev/null | cut -f1)
  NOW=$(date "+%H:%M:%S")
  if [ -n "$APK" ]; then
    STATUS='<span class="ok">✅ APK 已生成：'"$APKSZ"'</span><div class="row" style="margin-top:10px;color:#a8a29e;font-size:13px">'"$APK"'</div>'
  else
    STATUS='<span class="wait">⏳ 组件下载 / 编译中…</span>'
  fi
  cat > progress.html << HTML
<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>APK 编译进度</title>
<style>body{background:#0f0f0f;color:#e7e5e4;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
.card{background:#1e1e22;border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:28px 36px;min-width:340px}
h1{font-size:15px;margin:0 0 16px;color:#a8a29e;font-weight:500;letter-spacing:1px}
.row{font-size:15px;margin:10px 0}.ok{color:#22c55e;font-size:18px;font-weight:700}.wait{color:#f59e0b;font-size:16px;font-weight:600}
.num{color:#22c55e;font-weight:700}.hint{color:#57534e;font-size:12px;margin-top:16px}</style></head><body><div class="card">
<h1>🔨 爱之歌·食记 — APK 编译进度（每5秒自动刷新）</h1>
<div class="row">更新时间: $NOW</div>
<div class="row">Gradle 组件缓存: <span class="num">${GB} MB</span></div>
<div class="row">状态: $STATUS</div>
<div class="hint">组件下载完成后自动进入编译；APK 生成后发送给安卓好友安装即可</div>
</div></body></html>
HTML
}
while true; do write_html; if find android-pwa -name "*.apk" 2>/dev/null | grep -q apk; then write_html; break; fi; sleep 5; done
write_html
