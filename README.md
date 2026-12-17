# V2Echo Cloudflare 通知助手

[V2Echo](https://app.v2echo.com) 的自托管多账号通知助手，运行在你自己的 **Cloudflare Workers + D1** 上，为 iPhone / iPad / Mac 提供个人消息提醒与关注提醒。

- **无需服务器与 Fork**：下载官方预构建包部署到自己的 Cloudflare 账号，一条命令原地更新。
- **多账号隔离**：单实例最多管理 20 个 V2EX 账号，凭据、扫描进度与设备授权相互隔离。
- **端到端加密**：Cookie、PAT 与本地缓存使用你的独立 `NOTIFIER_KEY` 加密存于 D1；推送正文按设备公钥加密（X25519 + AES-256-GCM），中转服务与 APNs 无法读取明文。
- **不标记已读**：仅检查首页未读数与 API v2，不访问网页 `/notifications`。
- **关注提醒（iOS / iPadOS）**：支持最多 20 篇帖子新评论提醒与关注成员新帖提醒，App 扫码后同步管理。

> 个人远程提醒与关注提醒需 V2Echo Pro，且需自行部署维护本助手。旧 Docker 助手已停止维护，迁移见 [从旧 Docker 助手迁移](docs/deployment.md#从旧-docker-助手迁移)。

## 环境要求

- **Cloudflare 账号和浏览器**。免费账号即可开始。可以等向导打开授权页时再登录，使用默认网址也可以完成部署。[注册 Cloudflare 账号](https://dash.cloudflare.com/sign-up)
- **Node.js 和 npm**。首次安装推荐 **Node.js 22.23.0**，官方安装包自带 npm。已安装 Node.js 的用户可使用 `22.x`（最低 `22.23.0`）、`24.x`（最低 `24.22.0`）或 `26.x`（最低 `26.12.0`）。[下载 Node.js 22.23.0](https://nodejs.org/en/download/archive/v22.23.0)

如果平时用 nvm 管理 Node.js，源码和预构建包根目录的 `.nvmrc` 都固定为 `22.23.0`。在该目录运行 `nvm install` 即可安装并启用这个版本，已经安装过则运行 `nvm use`。[nvm 使用说明](https://github.com/nvm-sh/nvm#nvmrc)

## 快速部署

1. 在最新正式版的 **Assets**（附件）里，下载文件名以 `v2echo-notifier-cf-v` 开头、以 `.tar.gz` 结尾的预构建包。[下载正式版](https://github.com/wizcheu/v2echo-notifier-cf/releases/latest)
2. 用系统解压工具将它解压到一个准备长期保留的文件夹。在能看到 `package.json` 和 `README.md` 的那一层打开终端。
3. 逐行运行下面两条命令。`npm install` 会把 Cloudflare 命令行工具安装在当前目录。等安装结束，再运行第二条。

```bash
npm install
npm run setup
```

在自己的电脑上部署时，授权方式按回车选 `1`，在这台电脑的浏览器中登录并确认。通过 SSH 或用另一台设备授权时，选 `2`，按终端提示核对设备码。

授权后回到终端选择账号。如果向导提示手填**帐户 ID（Account ID）**，请在 Cloudflare 控制台进入目标账号，点击**右上角铃铛旁的人形图标**，再点**复制帐户 ID（Copy Account ID）**。这一项就在**退出登录（Log out）**上方。回到终端粘贴，按回车（Enter）继续。[打开 Cloudflare 控制台](https://dash.cloudflare.com/)

接下来按提示选择网址和数据库。向导会生成登录密码和加密密钥，请把 `private/secrets.env` 里的 `ADMIN_TOKEN` 与 `NOTIFIER_KEY` 备份到密码管理器，再确认发布。首次使用终端、想先预览向导（`npm run setup -- --help`），或拿不准某一步该填什么，可按分步指南操作。[首次部署分步指南](docs/deployment.md#首次部署分步指南)

向导会检查 Zero Trust。已有有效订阅时自动接入 Gateway。若尚未开通，可输入 `y` 授权开通免费版，按回车跳过也能部署。参见 [Gateway 开通条件和费用](docs/deployment.md#cloudflare-gateway)。

## 首次配置

打开终端输出的助手 HTTPS 地址：

1. **登录**：输入 `private/secrets.env` 中的 `ADMIN_TOKEN`。
2. **添加账号**：进入 **设置 → 账号与凭据 → 添加账号**，粘贴同一 V2EX 账号的完整 Cookie（含 `A2=`）和 [PAT](https://www.v2ex.com/settings/tokens)。
3. **配对 App**：进入 **设置 → 设备配对** 生成二维码，在 V2Echo 的个人远程提醒中扫码（macOS 复制粘贴）并确认地址。
4. **开启通知**：在 **概览** 打开 **通知服务**，可在 **设置 → 通知策略** 发送测试通知确认送达。

## 更新

登录管理台后，若有新的正式版，点击顶栏的 **有新版** 即可打开该版本的 GitHub Release。也可以在 **设置 → 网络与诊断 → 版本与更新** 手动检查并复制升级命令，在本机部署目录执行：

```bash
npm run update              # 更新到最新正式版
npm run update -- v1.0.0    # 更新到指定版本
npm run update -- --gateway # 重新检查 Zero Trust，按提示开通并接入 Gateway
```

更新会自动校验 `SHA256SUMS.txt`、执行增量 D1 迁移并发布，保留云端密钥、数据与通知开关。

## 常见问题

- **Cookie 和通知内容会经过 V2Echo 服务器吗？** Cookie / PAT 加密保存在你自己的 D1，由你的 Worker 通过所选网络出口请求 V2EX。推送标题与正文在你的 Worker 内按设备公钥加密后才经中转投递。
- **Cloudflare 免费额度够用吗？** 多数个人场景可用，默认北京时间 08:00–24:00 运行，可在 **设置 → 通知策略** 调大检查间隔。判定方法见 [免费额度评估](docs/deployment.md#如何判定免费额度是否足够)。
- **检查日志出现红色「N 异常」怎么办？** 代表近 24 小时有检查失败或中断，可在 **检查日志** 筛选排查后点击 **清除红点**。直连 V2EX 持续出现 403 时，可在 **设置 → 网络与诊断 → 网络出口** 查看 Gateway 开启方法或配置代理。
- **忘记 `ADMIN_TOKEN` 怎么办？** 可单独更换，不影响已有数据：
  ```bash
  npx cf workers secrets update ADMIN_TOKEN --worker <Worker名称> --type secret_text
  ```

## 更多文档

- 首次安装、向导每一项的填写示例、常见问题，以及手动部署、迁移与免费额度评估，见[部署与运维指南](docs/deployment.md)。
- [架构与开发参考](docs/architecture.md)：多账号隔离、推送与关注契约、接口说明、代理与本地开发测试。
