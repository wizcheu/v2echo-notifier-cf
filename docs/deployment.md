# 部署与运维指南

## 首次部署分步指南

### 1. 准备账号和电脑

准备一个自己能管理的 Cloudflare 账号、一台能联网的电脑和浏览器。Worker 是在 Cloudflare 上运行助手的程序，D1 是保存助手设置和记录的云端数据库。选择 Cloudflare 提供的 `workers.dev` 网址就能开始使用。[注册 Cloudflare 账号](https://dash.cloudflare.com/sign-up)

在电脑上安装 Node.js，npm 会随官方安装包一起装好。首次安装推荐 **22.23.0**，例如 Mac 用户可在下载页的 **Installer Packages** 选择 macOS 的 `.pkg` 安装包。[下载 Node.js 22.23.0](https://nodejs.org/en/download/archive/v22.23.0) · [全部支持版本与 nvm 用法](../README.md#环境要求)

安装后重新打开终端，逐行输入下面两条命令，每行按一次回车。`node -v` 应显示 `v22.23.0` 或其他受支持的版本，`npm -v` 应显示一个版本号。使用 Windows 上的 WSL 时，请在同一个 Linux 环境中安装 Node.js 并执行后续命令。[微软 WSL 说明](https://learn.microsoft.com/zh-cn/windows/wsl/about)

```bash
node -v
npm -v
```

### 2. 解压并在正确的目录打开终端

1. 在最新正式版页面展开 **Assets**，下载名字形如 `v2echo-notifier-cf-vX.Y.Z.tar.gz` 的附件，文件名里的版本号以页面为准。`Source code` 两项是给开发者用的源码。[打开最新正式版](https://github.com/wizcheu/v2echo-notifier-cf/releases/latest)
2. 用系统解压工具把文件解压到一个专用文件夹，保留这个文件夹供以后更新。打开文件夹，直到能同时看见 `package.json`、`README.md` 和 `self-host.mjs`。
3. 在这一层打开终端。例如在 Mac 上，打开「终端」，输入 `cd` 再按一次空格，把刚才的文件夹拖进终端窗口，然后按回车。

如果希望先校验下载，可将同一版本的 `SHA256SUMS.txt` 与压缩包放到同一个文件夹。在 Mac 的终端进入这个文件夹，运行 `shasum -a 256 -c SHA256SUMS.txt`，看到压缩包名后面显示 `OK` 即为通过。

### 3. 安装部署工具并启动向导

在含有 `package.json` 的目录逐行运行，等第一条命令结束后再输入第二条。

```bash
npm install
npm run setup
```

`npm install` 会下载本项目使用的 Cloudflare 命令行工具 `cf`。使用预构建包时，电脑上只需准备好 Node.js 和 npm，Git、Docker 和全局 Wrangler 都可以跳过。想先看看向导会问什么，可运行 `npm run setup -- --help`，看完再运行上面的第二条命令。

### 4. 跟着终端提示填写

| 向导提示 | 第一次部署时怎么做 |
| --- | --- |
| 选择授权方式 | 浏览器和终端在同一台电脑上时，按回车选 `1`。在 Cloudflare 页面登录并确认，浏览器会跳回本机地址 `localhost`。如果页面没有自动打开，把终端显示的链接粘贴到这台电脑的浏览器。使用 SSH 或通过另一台设备授权时，选 `2`，在另一台设备打开链接并核对一次性设备码。向导确认登录有效后会继续。[Cloudflare 登录说明](https://developers.cloudflare.com/cf/get-started/#sign-in) |
| 选择 Cloudflare 账号 | 只有一个账号时会自动选中。有多个时，对照名称，输入要部署到的账号编号再按回车。只有向导提示手填 ID 时才需要下方的复制步骤。 |
| Worker 名称 | 首次部署一个助手，按回车使用 `v2echo-notifier-cf`。如果同一账号已有另一个同名服务，输入一个独立名称，例如 `my-notifier`。 |
| 自定义域名 | 直接按回车即可使用默认网址，形如 `https://<Worker 名称>.<账号子域名>.workers.dev`。已有托管在此账号的域名时，也可填纯域名，例如 `notifier.example.com`。[workers.dev 网址说明](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) |
| D1 数据库 | 新助手按回车选 `1`，这一步会立即在该账号创建数据库。重装已有助手时，请先恢复原来的 `private/secrets.env`。同名库可直接确认复用，其他已有库选 `2`，从列表或控制台复制该库的 Database ID（带四个连字符的 UUID）。[打开 D1 数据库列表](https://dash.cloudflare.com/?to=/:account/workers/d1) |
| 上传密钥、确认部署 | 向导将两个密钥保存在部署目录的 `private/secrets.env`。先备份到密码管理器，再按回车同意上传到自己的 Worker。核对显示的 Worker 名称和账号，按回车继续部署。若在确认部署时输入 `n`，本地配置和已创建的 D1 会保留，下次可在原目录重跑向导。 |
| Zero Trust 免费版（可选） | 确认部署后，已有有效订阅的账号自动接入 Gateway。看到开通提示时，核对账号和费用，输入 `y` 授权开通，按回车跳过。无法确认订阅时，可按 `S` 跳过。[开通条件和费用](#cloudflare-gateway) |

**看到「请粘贴 32 位帐户 ID（Account ID）」时**

1. 在浏览器打开 Cloudflare 控制台（Dashboard）。如果能管理多个账号，先进入本次部署使用的账号。[打开 Cloudflare 控制台](https://dash.cloudflare.com/)
2. 点击**页面右上角、铃铛旁边的人形图标（profile icon）**。展开菜单后，在下方找到**复制帐户 ID（Copy Account ID）**并点击。它就在**退出登录（Log out）**的正上方，点击后 ID 就在剪贴板里了。
3. 切回运行 `npm run setup` 的终端，粘贴并按回车（Enter）。帐户 ID 由 32 个十六进制字符组成（0–9、a–f）。域名页面的 **Zone ID** 格式相似，请认准菜单里的 **Account ID**。

如果菜单里找不到这一项，点击控制台的**搜索（Search）**，或按 Mac 的 `⌘K`、其他系统的 `Ctrl+K`。搜索 `Copy account ID` 并点击同名结果，也能复制。[Cloudflare 搜索入口图解](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/#copy-your-account-id)

### 5. 打开自己的助手

看到「部署完成」后，用浏览器打开终端输出的 HTTPS 地址。用文本编辑器打开部署目录下的 `private/secrets.env`，复制 `ADMIN_TOKEN=` 后双引号里的内容，作为助手管理台的登录密码。`NOTIFIER_KEY` 用于解密 D1 中保存的凭据，恢复已有助手时需要原值。首次登录后再添加 V2EX 账号、配对设备并发送测试通知。[首次配置步骤](../README.md#首次配置)

### 遇到问题时

| 看到什么 | 可以怎么处理 |
| --- | --- |
| `node` 或 `npm` 提示 `command not found`，或 Node.js 版本不符 | 完成第 1 步并重新打开终端，再运行 `node -v` 和 `npm -v`。使用 nvm 时，在解压目录运行 `nvm install`。 |
| npm 提示找不到 `package.json`（`ENOENT`）或 `Missing script: setup` | 回到第 2 步，在包含 `package.json` 和 `self-host.mjs` 的那一层重新打开终端。 |
| 向导提示需要安装 `cf` | 在同一目录运行 `npm install`。等安装成功后再运行 `npm run setup`。 |
| 设备授权页提示 `Could not start device verification` | 按 `Ctrl+C` 退出这次等待。在本机部署时，可在同一目录运行 `npx cf auth login --no-device`，在这台电脑的浏览器确认授权。运行 `npx cf auth whoami`，确认 `authenticated` 和 `tokenValid` 都为 `true` 后重跑向导。通过 SSH 使用设备码时，重新选 `2` 获取新的链接和代码。 |
| Cloudflare 提示注册 `workers.dev` 子域名 | 按页面或终端提示为自己的账号选一个可用名称。Worker 名称和这个子域名会一起组成助手的网址。[Cloudflare 子域名说明](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/#configure-workersdev) |
| Cloudflare 提示权限不足 | 在控制台核对当前账号能否管理 Workers 和 D1。若选错登录账号，在本机部署目录运行 `npx cf auth login --no-device --force`，用目标账号重新授权。重跑向导时，若询问是否沿用旧部署配置，输入 `n` 重新选择账号。 |

## Cloudflare Gateway

在 **设置 → 网络与诊断 → 网络出口** 查看 V2EX 请求实际使用的出口。启用的自定义代理优先，其次是 Gateway，均未配置时直连。Gateway 仅用于 V2EX，仍可能遇到 403。

安装和更新共用同一套向导。脚本先读取目标账号的订阅，已有有效套餐时直接复用。若尚未开通，脚本会核对免费套餐价格，只有在交互式终端输入 `y` 或 `yes` 才提交一次开通请求。按回车跳过，成功部署后会在本机 `deployment.local.json` 记住选择。后续普通更新沿用该选择。

- **开通条件** 需要经过验证的邮箱、已保存的支付方式和账单权限。旧的 CLI 授权可能需要按 `L` 重新登录。若提示无法确认开通结果，先在控制台核对所选账号的 Zero Trust 订阅，按回车重新检查、`S` 跳过或 `Q` 取消部署。已开通的订阅会保留。[Cloudflare 授权说明](https://developers.cloudflare.com/changelog/post/2026-11-25-activate-pay-as-you-go-cli-mcp/)
- **费用** 脚本只申请按月续订的 `TEAMS_FREE`，每月 0 美元，最多 50 名用户。Workers VPC 公测期间免费。其他计量服务超过免费额度可能收费，具体以账号套餐为准。[Workers VPC 价格](https://developers.cloudflare.com/workers-vpc/platform/pricing/)
- **旧版部署目录** 如果预构建包的 `self-host.mjs` 旁没有 `gateway.mjs`，请把[新版预构建包](https://github.com/wizcheu/v2echo-notifier-cf/releases/latest)解压到新目录，复制原来的 `deployment.local.json` 和 `private/secrets.env`，在新目录运行 `npm install`。普通更新只更新云端 Worker，无法替换本机旧脚本。

跳过后需要启用，或希望停止使用 Gateway 时，在部署目录运行相应命令。

```bash
npm run update -- --gateway                # 重新检查并提示授权
npm run update -- --skip-gateway           # 移除绑定，保留 Cloudflare 订阅
npm run update -- --from-source --gateway  # 仅源码目录可用
```

`npm run setup` 也支持 `--gateway` 和 `--skip-gateway`。非交互更新不会创建订阅。账单授权只在本机完成，管理网页仅显示 Worker 是否绑定了 Gateway。

## 手动分步部署（源码 / CI）

```bash
git clone https://github.com/wizcheu/v2echo-notifier-cf.git
cd v2echo-notifier-cf
npm ci
npx cf auth login --no-device          # 本机浏览器授权。CI 可改为设置 CLOUDFLARE_ACCOUNT_ID 和 CLOUDFLARE_API_TOKEN
npx cf d1 create --name v2echo-notifier-cf
```

1. 复制 `deployment.example.json` 为 `deployment.local.json` 并填写真实值：
   ```json
   {
     "accountId": "32位小写Cloudflare账号ID",
     "databaseId": "D1数据库真实UUID",
     "workerName": "v2echo-notifier-cf"
   }
   ```
   如需绑定自定义域名，增加 `"domain": "notifier.example.com"`（不含 `https://`，不填则默认使用 `*.workers.dev`）。
2. 生成密钥文件 `private/secrets.env`（权限 `0600`，请备份到密码管理器）：
   ```bash
   mkdir -p private && chmod 700 private
   cat <<EOF > private/secrets.env
   ADMIN_TOKEN="$(openssl rand -hex 32)"
   NOTIFIER_KEY="$(openssl rand -hex 32)"
   EOF
   chmod 600 private/secrets.env
   ```
3. 迁移、构建并首次发布：
   ```bash
   npx cf d1 migrations apply <D1数据库UUID>
   npm run build
   npx cf deploy --prebuilt --mode production --secrets-file private/secrets.env
   ```
4. 访问 `https://<助手域名>/api/app/v1/health` 返回 `{"status":"ok"}` 后，打开首页登录并添加账号。

> **自定义域名 HTTPS**：App 直连要求 HTTPS 且不跟随重定向，请在 Cloudflare 开启 **Always Use HTTPS**（`cloudflare/https-redirect.json` 为示例模板）。

## 日常更新

```bash
npm run update                   # 拉取最新官方预构建包、校验 SHA-256、增量迁移并发布
npm run update -- v1.0.0         # 更新到指定版本
npm run update -- --from-source  # 源码目录内本地构建发布
```

常规更新不覆盖云端 `ADMIN_TOKEN`、`NOTIFIER_KEY`、D1 数据与通知开关。单独轮换登录密码：

```bash
npx cf workers secrets update ADMIN_TOKEN --worker <Worker名称> --type secret_text
```

## 数据库迁移

迁移脚本位于 `migrations/`，由 D1 的 `d1_migrations` 自动记账：

- **新库与常规升级**：先执行 `npx cf d1 migrations apply <databaseId>`，再发布代码（`npm run setup` / `npm run update` 已内置该顺序）。
- **历史老库专项升级**：若旧库仍待执行 `0005_remove_probes.sql` 或 `0018_multi_account.sql`，`npm run update` 会主动阻断。升级前先暂停旧 Worker Cron、保留 D1 恢复点与原 `NOTIFIER_KEY`，按编号执行迁移并核对 `d1_migrations` 后再部署新版。迁移后不可仅回滚 Worker 代码。

## 从旧 Docker 助手迁移

1. 部署本助手（保留旧 Docker 实例），在 **设置 → 账号与凭据** 添加对应 V2EX 账号的 Cookie 与 PAT。
2. 在 **设置 → 设备配对** 生成二维码，在各台设备的 V2Echo 扫码迁移（多设备用 **添加接收设备**；整组一次切换可在新未绑定实例使用 **接替已有通知助手**）。
3. 开启通知服务并确认全部设备正常接收后，再停止旧 Docker 容器。

> 旧 SQLite 的历史通知、去重与未发队列不自动迁移；避免新旧实例长时间并行以免重复提醒。

## 本地开发

```bash
npm ci
node scripts/init-local.mjs
npm run db:local
npm run dev
```

访问 `http://127.0.0.1:5188`，用 `.dev.vars` 中的 `ADMIN_TOKEN` 登录。本地不自动触发 Cron，可在 **设置 → 网络与诊断** 点击 **执行到期检查**。

## 维护者发版

- `.github/workflows/ci.yml`：PR / `main` 推送自动执行检查、测试、打包与 `cf deploy --dry-run`。
- `.github/workflows/release.yml`：更新 `package.json` 的 `version` 后推送 `v*` 标签（或在 Actions 手动触发），自动生成并发布预构建包 `v2echo-notifier-cf-v<version>.tar.gz` 与 `SHA256SUMS.txt`。

## 如何判定免费额度是否足够

建议在实际 **Workers Free** 账号连续运行 **72 小时**后综合核对：

1. 在 **推送记录** 与 **检查日志** 核对真实通知与错误类型（429、验证页、中断）。
2. 在 **设置 → 网络与诊断** 核对应用记录的 Worker 调用、D1 读写行与 V2EX API 消耗，并在 Cloudflare **Worker Observability** 核对实际 CPU 时间。
3. 如用量偏高，可在 **设置 → 通知策略** 调大检查间隔或缩窄每日检查时段。

**Free 参考限额（2026-10-21 核对）**：Workers 100,000 请求/天、10 ms CPU/次；D1 读 5,000,000 行/天、写 100,000 行/天、单库 500 MB。最新口径见 [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) 与 [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)。
