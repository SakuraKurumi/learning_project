# 决策记录：群内账号版（二期）

## 已确定

| 决定 | 理由 | 时间 |
|---|---|---|
| 做「账号 + 云端数据」二期，用 CloudBase 环境（mygo-checkin-d2gt2ayisf7cb9c9d，体验版至 2027-06-01） | 根治换设备丢数据、微信/浏览器存储隔离、Key 前端暴露三大痛点 | 2026-12-02 |
| 登录方式：邀请码 + 用户名密码 | 零成本、防外人进、忘密码管理员可重置；手机号短信（要付费+签名）、微信网页登录（要企业资质）均不值得为 10 人折腾 | 2026-12-02 |
| 数据范围：纯隔离，每人只能看/改自己的，不做互看 | 群友需求就是各记各的；架构最简单；互看已在 Q1 拷打中被否定 | 2026-12-02 |
| 豆包 Key 移到云函数（服务端中转），前端不再打包 Key | 网页里的 Key 加密无意义（浏览器内代码皆可提取），服务端中转是唯一真解 | 2026-12-02 |
| 老数据迁移：保留本地导出功能，登录后可把本地数据上传到自己的云端账号 | 群友可能已在本地/微信里记了数据，不能让他们重新开始 | 2026-12-02 |

## 待定

- 云函数 AI 中转采用流式（SSE，教练打字机效果保留）还是非流式（一次性出结果），取决于 HTTP 网关对 SSE 的支持程度
- 静态版（免登录、数据在本机）入口是否长期保留
- 体验版到期（2027-06-01）后续费或迁移

## 2026-12-02 晚：后端数据层已建成（已验证）

- 用户名密码登录：**已启用**（新平台默认开启，环境自带 administrator 用户）
- 数据库 = **PostgreSQL**（CloudBase 2.0 新平台；老控制台数据库页已迁移至此）
- 已建表（与用户其他项目 aisong_*/checkins/members/songs 表并存，未动它们）：
  - `diary_snapshots(uid pk, data jsonb, updated_at)`，RLS：`uid = current_setting('request.jwt.claim.sub', true)`
  - `diary_invites(code pk, created_at, used_by_uid, used_at)`，已插入邀请码 **`AISON-7K2M-9QF4`**（未使用）
- RPC 函数：`check_invite(p_code)`、`claim_invite(p_code)`（security definer，**必须登录**才能领取）
- 平台 RLS 身份变量：`current_setting('request.jwt.claim.sub', true)`（不是 Supabase 的 auth.uid()；控制台会对 auth.uid() 弹检测框）
- HTTP 网关已开启，默认域名 `mygo-checkin-d2gt2ayisf7cb9c9d-1546846494.ap-shanghai.app.tcloudbase.com`（静态托管用）；API 网关域名 `https://mygo-checkin-d2gt2ayisf7cb9c9d.api.tcloudbasegateway.com`（数据/AI 请求用）
- **Publishable Key 已生成**（公开安全，给前端 SDK init 用 accessKey 参数），完整值已录入 `src/cloud/tcb.ts`

## 2026-12-02 晚：前端接入遇到的坑

- npm `@cloudbase/js-sdk` 3.11.2 / 4.0.0 均**不含**文档描述的 `app.rdb()` / `signUpWithUsernameAndPassword`（4.0.0 的 auth 组件只有 registerAuth 存根）；webv3 文档与 npm 包版本不同步
- 解决路径：已把 **CloudBase MCP** 写入 `~/.zcode/cli/config.json`（mcp.servers.cloudbase，npx 启动器），**重启会话后用 MCP 官方工具**操作（建用户、查库、部署函数），前端数据层改走 MCP/HTTP 直连验证过的路径
- 注册模式确认：SDK 的 signUp 仅支持手机/邮箱验证码，**用户名密码账号由管理员在控制台「用户管理→新建用户」创建**后发给群友登录；邀请码 RPC 用于登录时校验+绑定

## 剩余待办（重启后继续）

1. MCP 工具验证可用 → 用它在身份认证创建测试用户
2. 前端登录页（#/auth）：用户名+密码登录 → JWT → rdb 快照读写（fetch/upsert/rpc）
3. 本地 ⇄ 云端快照同步（state.tsx 已写好 cloud 状态与防循环逻辑，接口名对齐即可）
4. 老数据迁移：本地导出文件 → 登录后导入 → 自动上云
5. AI 中转（Key 服务端保管）单独立项
6. 部署 + 全流程测试 + commit/push

## 现状基线

- 线上静态版：https://mygo-checkin-d2gt2ayisf7cb9c9d-1546846494.tcloudbaseapp.com
- 代码仓库：SakuraKurumi/learning_project（MIT，注明二开自 maxgfr/calorie-ai-tracker）
- 豆包模型：doubao-seed-2-1-lite-260915（Key 在 .env.local，不入库；当前打包进前端）

## 2026-12-02 晚：账号体系 v1 交付（已上线验证）

- 强制登录门禁：未登录显示登录页（App.tsx LoginView），登录一次记住状态（refresh_token 自动续期），退出登录后需重新登录
- 群友自改昵称：设置页「我的昵称」，走 /auth/v1/user/basic/edit（登录 token 即可，无需二次验证），已实测持久化
- 群友改密码：平台要求手机/邮箱验证码二次验证，账号未绑定手机邮箱故暂不可行 → 忘记密码由管理员在控制台用户管理处理；后续可给账号补绑邮箱解锁自助改密
- 管理员应用内建账号：网关 API 无管理端建用户接口（auth.openapi.yaml 已确认），账号创建保留在控制台「身份认证→用户管理→新建用户」
- 登录响应含 refresh_token（30 天），续期端点 POST /auth/v1/token {grant_type:"refresh_token"}

## 2026-12-03：登录改为可选（本地模式）

- 决定：登录页新增「跳过登录，直接记录」——不登录走原标准版逻辑（数据只存本机浏览器 IndexedDB，AI 照常），登录则自动上云；跳过选择记在 localStorage（cloud-local-mode），刷新免选；设置页登录后本地记录自动合并上传（沿用 merge 双向合并）；退出登录回登录页重新选
- 动机：体验版身份认证用户数实测 8 个封顶（建 user07+ 报「授权用户数超过套餐配额上限」，个人版 ¥39.9/月=200 个），不想升级就放开免登录入口，群的边界靠私发账号维持
- 实现：tcb.ts localModeEnabled/setLocalMode；state.tsx CloudStatus.localMode + cloudUseLocal（登录/退出时清标记）；App.tsx 门禁 `!cloud.user && !cloud.localMode` 才显示登录页，桌面顶栏未登录时显示「本地模式」胶囊（点击去设置）；Day.tsx 未登录欢迎区只显示问候语；Settings.tsx 未登录卡片带本地模式提示
- 风险提示（登录页已写明）：微信内置浏览器会清理网页存储，本地模式数据可能丢——重要数据仍建议登录账号
