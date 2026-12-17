#!/usr/bin/env node
/**
 * Standalone interactive setup & update helper for self-hosting v2echo-notifier-cf
 * on your own Cloudflare account. Works both inside an extracted GitHub Release
 * tarball (zero Git / zero source compilation) and inside a source checkout.
 */

import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chooseGateway, gatewayOption } from "./gateway.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.basename(SCRIPT_DIR) === "scripts" ? path.resolve(SCRIPT_DIR, "..") : SCRIPT_DIR;

const RELEASE_REPO = "wizcheu/v2echo-notifier-cf";
const RELEASE_WEB_BASE = `https://github.com/${RELEASE_REPO}/releases`;
const RELEASE_API_BASE = `https://api.github.com/repos/${RELEASE_REPO}/releases`;
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);
const PLACEHOLDER_DB_ID = "00000000-0000-4000-8000-000000000001";
const ACCOUNT_ID_RE = /^[a-f0-9]{32}$/;
const UUID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const WORKER_NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/;
const TAG_RE = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const GATED_MIGRATIONS = new Set(["0005_remove_probes.sql", "0018_multi_account.sql"]);

const cfBin = path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "cf.cmd" : "cf");
const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;

/** Extract JSON payload from `cf` CLI stdout even if non-JSON preamble text appears. */
export function parseJsonOutput(raw) {
  const cleaned = String(raw ?? "").replace(ANSI_RE, "").trim();
  if (!cleaned) return null;
  try {
    return JSON.parse(cleaned);
  } catch {
    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (ch !== "[" && ch !== "{") continue;
      try {
        return JSON.parse(cleaned.slice(i));
      } catch {
        // Keep scanning for the actual JSON start.
      }
    }
    return null;
  }
}

/** Validate and normalize deployment.local.json fields (matches deployment-config.ts). */
export function buildDeploymentConfig(input) {
  const accountId = String(input?.accountId ?? "").trim().toLowerCase();
  const databaseId = String(input?.databaseId ?? "").trim().toLowerCase();
  const workerName = String(input?.workerName ?? "v2echo-notifier-cf").trim().toLowerCase();
  const domain = input?.domain ? String(input.domain).trim().toLowerCase() : undefined;
  const pushService = input?.pushService ? String(input.pushService).trim().toLowerCase() : undefined;
  const gateway = input?.gateway;
  if (gateway !== undefined && typeof gateway !== "boolean") throw new Error("gateway 必须是布尔值。");

  if (!ACCOUNT_ID_RE.test(accountId))
    throw new Error("Cloudflare Account ID 须为 32 位小写十六进制字符。");
  if (!isDatabaseId(databaseId))
    throw new Error("D1 Database ID 须为真实的 UUID，不能使用本地开发占位值。");
  if (!WORKER_NAME_RE.test(workerName))
    throw new Error("Worker 名称仅允许小写字母、数字和连字符，且以字母或数字开头。");
  if (domain !== undefined && !DOMAIN_RE.test(domain))
    throw new Error("自定义域名格式无效（请填写纯域名，例如 notifier.example.com，不要包含 https://）。");
  if (pushService !== undefined && !WORKER_NAME_RE.test(pushService))
    throw new Error("pushService 名称格式无效。");

  return {
    accountId,
    databaseId,
    workerName,
    ...(domain ? { domain } : {}),
    ...(pushService ? { pushService } : {}),
    ...(gateway !== undefined ? { gateway } : {}),
  };
}

function isDatabaseId(value) {
  return UUID_RE.test(value) && value !== PLACEHOLDER_DB_ID;
}

/** Apply user deployment settings to a prebuilt Build Output worker.config.json. */
export function patchWorkerConfig(workerConfig, deployment) {
  const config = buildDeploymentConfig(deployment);
  const patched = structuredClone(workerConfig);
  patched.name = config.workerName;
  if (config.domain) {
    patched.domains = [config.domain];
    patched.workersDev = false;
  } else {
    delete patched.domains;
    patched.workersDev = true;
  }
  patched.previewUrls = false;
  patched.env = patched.env && typeof patched.env === "object" ? { ...patched.env } : {};
  delete patched.env.PUSH_SERVICE;
  setGatewayBinding(patched, config.gateway);
  patched.env.DB = {
    type: "d1",
    name: config.workerName,
    id: config.databaseId,
  };
  return patched;
}

/** Parse KEY=VALUE lines from a dotenv secrets file without executing shell code. */
export function parseSecretsEnv(content) {
  const values = {};
  for (const line of String(content ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (value.length >= 2 && value[0] === value.at(-1) && (value[0] === '"' || value[0] === "'")) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

/** Verify a downloaded archive's SHA-256 digest against SHA256SUMS.txt. */
export function verifySha256(filePath, checksumText, fileName) {
  let expected = null;
  for (const line of String(checksumText ?? "").split(/\r?\n/)) {
    const match = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (match && match[2].trim() === fileName) {
      expected = match[1].toLowerCase();
      break;
    }
  }
  if (!expected) {
    throw new Error(`SHA256SUMS.txt 中未找到 ${fileName} 的校验值。`);
  }
  const actual = createHash("sha256").update(readFileSync(filePath)).digest("hex");
  if (actual !== expected) {
    throw new Error(`发布包 ${fileName} SHA-256 校验失败（期望 ${expected}，实际 ${actual}）。`);
  }
  return actual;
}

/**
 * Create private/secrets.env (0600) with random ADMIN_TOKEN and NOTIFIER_KEY if absent.
 * Never overwrites an existing file so NOTIFIER_KEY cannot be accidentally rotated.
 */
export function ensureSecretsFile(filePath) {
  if (existsSync(filePath)) {
    const existing = parseSecretsEnv(readFileSync(filePath, "utf8"));
    const valid =
      typeof existing.ADMIN_TOKEN === "string" &&
      existing.ADMIN_TOKEN.length >= 32 &&
      /^[0-9a-f]{64}$/.test(existing.NOTIFIER_KEY ?? "");
    return { created: false, valid };
  }
  mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const adminToken = randomBytes(32).toString("hex");
  const notifierKey = randomBytes(32).toString("hex");
  const content =
    "# V2Echo Notifier Cloudflare Worker Secrets (mode 0600, ignored by Git)\n" +
    "# Please back up ADMIN_TOKEN and NOTIFIER_KEY in your password manager.\n" +
    "# NEVER rotate NOTIFIER_KEY on an existing database or stored data cannot be decrypted.\n" +
    `ADMIN_TOKEN="${adminToken}"\n` +
    `NOTIFIER_KEY="${notifierKey}"\n`;
  writeFileSync(filePath, content, { flag: "wx", mode: 0o600 });
  return { created: true, valid: true };
}

/**
 * Detect legacy schema upgrades (0005 / 0018) on an existing non-empty database.
 * Brand-new databases (where 0001_initial.sql is also unapplied) are safe to initialize directly.
 */
export function detectGatedMigrations(pendingNames) {
  const names = new Set(pendingNames);
  if (names.has("0001_initial.sql")) return [];
  return [...names].filter((name) => GATED_MIGRATIONS.has(name)).sort();
}

function childEnv(extra = {}) {
  return {
    ...process.env,
    CF_SEND_TELEMETRY: "false",
    WRANGLER_SEND_METRICS: "false",
    NO_COLOR: "1",
    ...extra,
  };
}

function runInteractive(command, args, { cwd = ROOT, env = {} } = {}) {
  console.log(`\n→ ${path.basename(command)} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd,
    env: childEnv(env),
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`命令执行失败（退出码 ${result.status}）：${path.basename(command)} ${args.join(" ")}`);
  }
}

function runCapture(command, args, { cwd = ROOT, env = {} } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env: childEnv(env),
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function checkNodeVersion() {
  const pkgPath = path.join(ROOT, "package.json");
  if (!existsSync(pkgPath)) return;
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const requirement = pkg.engines?.node;
  if (!requirement) return;
  const current = process.versions.node.split(".").map(Number);
  const ok = requirement.split(" || ").some((term) => {
    const match = term.trim().match(/^(\^|>=)(\d+)\.(\d+)\.(\d+)$/);
    if (!match) return true;
    const min = match.slice(2).map(Number);
    const ge =
      current[0] > min[0] ||
      (current[0] === min[0] && (current[1] > min[1] || (current[1] === min[1] && current[2] >= min[2])));
    return ge && (match[1] === ">=" || current[0] === min[0]);
  });
  if (!ok) {
    throw new Error(
      `当前 Node.js 为 v${process.versions.node}，项目要求 ${requirement}。请按 README 的「环境要求」安装对应版本，再打开终端重试。`,
    );
  }
}

function ensureCfInstalled() {
  if (!existsSync(cfBin)) {
    throw new Error("请在含有 package.json 的部署目录运行 npm install，等 Cloudflare 命令行工具（cf）安装完成后重试。");
  }
}

function assertAllowedDownloadUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" || !ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname)) {
    throw new Error(`拒绝从不受信任的地址下载发布包：${rawUrl}`);
  }
}

export function parseReleaseTagFromLocation(location, baseUrl = `${RELEASE_WEB_BASE}/latest`) {
  if (!location) return null;
  let parsed;
  try {
    parsed = new URL(location, baseUrl);
  } catch {
    return null;
  }
  const prefix = `/${RELEASE_REPO}/releases/tag/`;
  if (parsed.origin !== "https://github.com" || !parsed.pathname.startsWith(prefix)) {
    return null;
  }
  let rawTag;
  try {
    rawTag = decodeURIComponent(parsed.pathname.slice(prefix.length).replace(/\/+$/, ""));
  } catch {
    return null;
  }
  if (!rawTag || rawTag.includes("/") || !TAG_RE.test(rawTag)) return null;
  return rawTag;
}

export function releaseAssetUrls(tag) {
  if (!TAG_RE.test(tag) || tag.includes("/")) {
    throw new Error(`版本号格式无效：${tag}（示例：v1.0.0）`);
  }
  const encodedTag = encodeURIComponent(tag);
  const archiveName = `v2echo-notifier-cf-${tag}.tar.gz`;
  const base = `${RELEASE_WEB_BASE}/download/${encodedTag}`;
  return {
    tag,
    archiveName,
    archiveUrl: `${base}/${encodeURIComponent(archiveName)}`,
    checksumUrl: `${base}/SHA256SUMS.txt`,
  };
}

async function fetchDownload(url, fetcher = fetch) {
  assertAllowedDownloadUrl(url);
  let current = url;
  for (let hops = 0; hops < 4; hops++) {
    const response = await fetcher(current, {
      redirect: "manual",
      headers: { "User-Agent": "v2echo-notifier-cf-updater" },
      signal: AbortSignal.timeout(30000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("下载重定向缺少目标地址。");
      const next = new URL(location, current).toString();
      assertAllowedDownloadUrl(next);
      current = next;
      continue;
    }
    if (!response.ok) {
      const error = new Error(`下载失败（HTTP ${response.status}）：${current}`);
      error.status = response.status;
      throw error;
    }
    return response;
  }
  throw new Error("下载重定向次数过多。");
}

export async function resolveLatestReleaseTag(fetcher = fetch) {
  const latestPageUrl = `${RELEASE_WEB_BASE}/latest`;
  try {
    const headResponse = await fetcher(latestPageUrl, {
      method: "HEAD",
      redirect: "manual",
      headers: { "User-Agent": "v2echo-notifier-cf-updater" },
      signal: AbortSignal.timeout(15000),
    });
    if (headResponse.status >= 300 && headResponse.status < 400) {
      const tag = parseReleaseTagFromLocation(headResponse.headers.get("location"), latestPageUrl);
      if (tag) return tag;
      throw new Error(
        "官方仓库尚未发布正式 Release；如在源码目录开发，可运行 npm run update -- --from-source。",
      );
    }
    if (headResponse.status === 404) {
      throw new Error(
        "官方仓库尚未发布正式 Release；如在源码目录开发，可运行 npm run update -- --from-source。",
      );
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("尚未发布正式 Release")) {
      throw error;
    }
    // Fall back to GitHub REST API if the web redirect check could not complete.
  }

  const metaResponse = await fetcher(`${RELEASE_API_BASE}/latest`, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "v2echo-notifier-cf-updater",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (metaResponse.status === 404) {
    throw new Error(
      "官方仓库尚未发布正式 Release；如在源码目录开发，可运行 npm run update -- --from-source。",
    );
  }
  if (metaResponse.status === 403 || metaResponse.status === 429) {
    throw new Error(
      `GitHub API 触发限流（HTTP ${metaResponse.status}）；请稍后重试，或直接指定版本运行 npm run update -- v<版本号>（如使用终端代理可加 NODE_USE_ENV_PROXY=1）。`,
    );
  }
  if (!metaResponse.ok) {
    throw new Error(`查询 GitHub Releases 失败（HTTP ${metaResponse.status}）。`);
  }

  const release = await metaResponse.json();
  const tag = String(release?.tag_name ?? "").trim();
  if (!TAG_RE.test(tag)) {
    throw new Error("未识别到有效的官方发布版本号。");
  }
  return tag;
}

export async function downloadAndExtractRelease(versionArg, workDir, fetcher = fetch) {
  const normalizedTag = versionArg
    ? versionArg.startsWith("v")
      ? versionArg
      : `v${versionArg}`
    : null;
  if (normalizedTag && !TAG_RE.test(normalizedTag)) {
    throw new Error(`版本号格式无效：${versionArg}（示例：v1.0.0）`);
  }

  console.log(`\n正在获取${normalizedTag ? `版本 ${normalizedTag} ` : "最新正式版本"}发布包…`);
  const tag = normalizedTag ?? (await resolveLatestReleaseTag(fetcher));
  const { archiveName, archiveUrl, checksumUrl } = releaseAssetUrls(tag);

  console.log(`正在下载 ${archiveName} 与 SHA256SUMS.txt…`);
  let archiveRes;
  let checksumRes;
  try {
    [archiveRes, checksumRes] = await Promise.all([
      fetchDownload(archiveUrl, fetcher),
      fetchDownload(checksumUrl, fetcher),
    ]);
  } catch (error) {
    if (error && typeof error === "object" && "status" in error && error.status === 404) {
      throw new Error(
        `未找到官方发布版本 ${tag} 或缺少预构建包，请检查版本号或前往 GitHub Releases 核对。`,
      );
    }
    throw error;
  }
  const archivePath = path.join(workDir, archiveName);
  writeFileSync(archivePath, Buffer.from(await archiveRes.arrayBuffer()));
  const checksumText = await checksumRes.text();
  const digest = verifySha256(archivePath, checksumText, archiveName);
  console.log(`SHA-256 校验通过：${digest.slice(0, 16)}…`);

  const extractDir = path.join(workDir, "release");
  mkdirSync(extractDir, { recursive: true });
  const tar = spawnSync("tar", ["-xzf", archivePath, "-C", extractDir], {
    stdio: "pipe",
    encoding: "utf8",
  });
  if (tar.status !== 0) {
    throw new Error(`解压发布包失败：${tar.stderr || tar.stdout}`);
  }
  return { tag, extractDir };
}

function setGatewayBinding(worker, enabled) {
  if (enabled) worker.env.V2EX_EGRESS = { type: "vpc-network", networkId: "cf1:network" };
  else delete worker.env.V2EX_EGRESS;
}

// Releases keep the compatible v0 layout for installed updaters. cf 1.x only accepts v1.
const workerFile = path.join("workers", "default", "worker.config.json");
export function preparePrebuilt(baseDir) {
  const output = path.join(baseDir, ".cloudflare", "output");
  const legacy = path.join(output, "v0");
  const current = path.join(output, "v1");
  if (!existsSync(current) && existsSync(path.join(legacy, workerFile))) renameSync(legacy, current);
  if (!existsSync(path.join(current, workerFile)) || existsSync(legacy))
    throw new Error("预构建目录缺失或存在多个版本，请重新解压安装包。");
}

function patchWorkerConfigFile(baseDir, deployment, fromSource = false) {
  const workerConfigPath = path.join(baseDir, ".cloudflare", "output", "v1", workerFile);
  if (!existsSync(workerConfigPath)) {
    throw new Error(`未找到预构建配置：${workerConfigPath}`);
  }
  const current = JSON.parse(readFileSync(workerConfigPath, "utf8"));
  const patched = fromSource ? current : patchWorkerConfig(current, deployment);
  if (fromSource && deployment.gateway !== undefined) setGatewayBinding(patched, deployment.gateway);
  writeFileSync(workerConfigPath, `${JSON.stringify(patched, null, 2)}\n`);
}

async function selectGateway(config, args, rl) {
  const gateway = await chooseGateway(config, args, {
    cf(command) {
      const result = runCapture(cfBin, command, { env: { CLOUDFLARE_ACCOUNT_ID: config.accountId } });
      return result.ok ? parseJsonOutput(result.stdout) : null;
    },
    ask: rl && process.stdin.isTTY ? prompt => rl.question(prompt) : null,
    login: rl && !process.env.CLOUDFLARE_API_TOKEN ? () => ensureAuth(rl, true) : null,
  });
  console.log(gateway ? "V2EX 默认出口为 Cloudflare Gateway。" : "本次不绑定 Gateway，仍可在网页设置代理。");
  return { ...config, gateway };
}

// Persist only a completed deployment. Never save authentication or billing data here.
function rememberGateway(deployPath, config) {
  if (config.gateway === undefined) return;
  const local = JSON.parse(readFileSync(deployPath, "utf8"));
  if (local.gateway === config.gateway) return;
  const target = buildDeploymentConfig(local);
  if (target.accountId !== config.accountId || target.workerName !== config.workerName || target.databaseId !== config.databaseId)
    throw new Error("部署目标已更改，未保存此次 Gateway 选择。");
  local.gateway = config.gateway;
  writeFileSync(deployPath, `${JSON.stringify(local, null, 2)}\n`, { mode: 0o600 });
}

function checkPendingGatedMigrations(databaseId, accountId, migrationsDir) {
  const args = ["d1", "migrations", "list", databaseId];
  if (migrationsDir) args.push("--dir", migrationsDir);
  const listed = runCapture(cfBin, args, { env: { CLOUDFLARE_ACCOUNT_ID: accountId } });
  if (!listed.ok) return;
  const text = `${listed.stdout}\n${listed.stderr}`;
  const pending = [...new Set(text.match(/\b\d{4}_[a-z0-9_]+\.sql\b/g) ?? [])];
  const gated = detectGatedMigrations(pending);
  if (gated.length > 0) {
    throw new Error(
      `检测到旧库专项迁移（${gated.join(", ")}），已停止自动升级。请先按文档完成备份与专项升级。`,
    );
  }
}

async function askValidated(rl, prompt, accepts, hint) {
  while (true) {
    const value = (await rl.question(`${prompt}： `)).trim().toLowerCase();
    if (accepts(value)) return value;
    console.log(hint);
  }
}

async function askYesNo(rl, prompt) {
  const answer = await askValidated(
    rl, `${prompt} [Y/n]`,
    (value) => ["", "y", "yes", "n", "no"].includes(value),
    "按回车或输入 y 表示同意，输入 n 表示不同意。",
  );
  return answer !== "n" && answer !== "no";
}

function printAccountIdHelp() {
  console.log("打开 Cloudflare 控制台（Dashboard）https://dash.cloudflare.com/，进入要部署的账号。");
  console.log("点击右上角铃铛旁的人形图标（profile icon），在「退出登录」（Log out）上方点击「复制帐户 ID」（Copy Account ID）。");
  console.log("回到终端粘贴刚复制的 ID，按回车（Enter）继续。");
}

function readCliSession() {
  const check = runCapture(cfBin, ["auth", "whoami"]);
  const identity = check.ok ? parseJsonOutput(check.stdout) : null;
  const authenticated = identity?.authenticated === true;
  return { authenticated, valid: authenticated && identity.tokenValid === true };
}

export async function ensureAuth(rl, force = false) {
  if (process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID) {
    console.log("检测到环境变量 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID，跳过浏览器登录。");
    return;
  }
  const session = readCliSession();
  if (session.valid && !force) {
    console.log("Cloudflare CLI 已登录。");
    return;
  }
  if (process.env.CLOUDFLARE_API_TOKEN) {
    throw new Error("无法验证 CLOUDFLARE_API_TOKEN，请检查网络和令牌权限。要改用浏览器登录，请先移除终端里的这个环境变量，再运行 npm run setup。");
  }
  console.log("  [1] 在这台电脑的浏览器授权（默认）");
  console.log("  [2] 在其他设备的浏览器授权（SSH 或无浏览器的终端）");
  const choice = await askValidated(
    rl, "选择授权方式（回车选 1，输入 n 取消）",
    (value) => ["", "1", "2", "y", "yes", "n", "no"].includes(value),
    "请输入 1、2 或 n。",
  );
  if (choice === "n" || choice === "no") throw new Error("已取消登录。");
  const loginArgs = ["auth", "login"];
  if (choice === "2") {
    console.log("在另一台设备打开终端显示的 Cloudflare 链接，核对设备码并确认授权。请保持此终端打开。");
    loginArgs.push("--device", "--no-browser");
  } else {
    console.log("在这台电脑上完成浏览器授权，页面会跳回 localhost。如果浏览器没有自动打开，请打开终端显示的链接。");
    loginArgs.push("--no-device");
  }
  if (force || session.authenticated) loginArgs.push("--force");
  runInteractive(cfBin, loginArgs);
  if (!readCliSession().valid) {
    throw new Error("未能确认 Cloudflare 授权。请运行 npx cf auth whoami 检查登录状态，再运行 npm run setup 重新授权。");
  }
  console.log("Cloudflare CLI 已登录。");
}

export async function pickAccountId(rl) {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID ?? "").trim().toLowerCase();
  if (ACCOUNT_ID_RE.test(accountId)) return accountId;
  const listed = runCapture(cfBin, ["accounts", "list"]);
  const parsed = listed.ok ? parseJsonOutput(listed.stdout) : null;
  const accounts = Array.isArray(parsed)
    ? parsed.filter((item) => item && ACCOUNT_ID_RE.test(String(item.id ?? "").toLowerCase()))
    : [];

  if (accounts.length === 1) {
    console.log(`已自动识别 Cloudflare 账号：${accounts[0].name ?? "默认账号"} (${accounts[0].id})`);
    return String(accounts[0].id).toLowerCase();
  }
  if (accounts.length > 1) {
    console.log("\n检测到多个 Cloudflare 账号：");
    accounts.forEach((account, index) => {
      console.log(`  [${index + 1}] ${account.name ?? "未命名"} (${account.id})`);
    });
    const choice = await askValidated(
      rl, "请输入要部署到的账号编号（回车选 1）",
      (value) => !value || accounts.some((_, i) => value === String(i + 1)),
      `请输入列表中的编号（1 到 ${accounts.length}）。`,
    );
    return String(accounts[Number(choice || 1) - 1].id).toLowerCase();
  }
  console.log("\n未能自动列出账号，请从 Cloudflare 控制台复制账号 ID。");
  printAccountIdHelp();
  return askValidated(
    rl, "请粘贴 32 位帐户 ID（Account ID）", (value) => ACCOUNT_ID_RE.test(value),
    "帐户 ID 应为 32 个十六进制字符（0–9、a–f）。请在右上角人形图标的菜单中再次点击「复制帐户 ID」（Copy Account ID），然后重新粘贴。",
  );
}

async function pickDatabaseId(rl, accountId, workerName) {
  console.log("\nD1 是 Cloudflare 为助手保存账号设置和通知记录的数据库。");
  const listed = runCapture(cfBin, ["d1", "list"], { env: { CLOUDFLARE_ACCOUNT_ID: accountId } });
  const parsed = listed.ok ? parseJsonOutput(listed.stdout) : null;
  const databases = Array.isArray(parsed)
    ? parsed.filter((item) => item && UUID_RE.test(String(item.uuid ?? "").toLowerCase()))
    : [];

  const matched = databases.find((item) => item.name === workerName);
  if (matched) {
    console.log("如要沿用已有助手的数据，请先把原来的 private/secrets.env 放回部署目录。");
    if (await askYesNo(rl, `使用同名 D1 数据库「${matched.name}」(${matched.uuid}) 吗？`)) {
      return String(matched.uuid).toLowerCase();
    }
    console.log("如要创建独立的新库，请按 Ctrl+C 退出，重跑向导并选用其他 Worker 名称。也可以继续填写另一个已有数据库的 UUID。");
    return askDatabaseId(rl);
  }

  console.log(`  [1] 立即在 Cloudflare 创建数据库「${workerName}」（首次部署推荐）`);
  console.log("  [2] 手动输入已有 D1 数据库的 UUID");
  if (databases.length > 0) {
    console.log("  当前账号已有 D1 列表：");
    for (const db of databases) {
      console.log(`      - ${db.name}: ${db.uuid}`);
    }
  }
  const mode = await askValidated(
    rl, "请选择数据库操作（回车选 1）",
    (value) => ["", "1", "2"].includes(value), "输入 1 创建数据库，或输入 2 使用已有数据库。",
  );
  if (mode === "2") return askDatabaseId(rl);

  console.log(`\n正在创建 D1 数据库「${workerName}」…`);
  const created = runCapture(cfBin, ["d1", "create", "--name", workerName], {
    env: { CLOUDFLARE_ACCOUNT_ID: accountId },
  });
  const createdData = created.ok ? parseJsonOutput(created.stdout) : null;
  const createdUuid = String(createdData?.uuid ?? createdData?.result?.uuid ?? "").toLowerCase();
  if (isDatabaseId(createdUuid)) {
    console.log(`已创建 D1 数据库：${workerName} (${createdUuid})`);
    return createdUuid;
  }
  console.error(created.stderr || created.stdout || "未能取得新建数据库的 UUID。");
  console.log(`请先在控制台的 D1 SQL database 中查找「${workerName}」。如果列表里没有它，再点 Create Database 创建。`);
  return askDatabaseId(rl);
}

function askDatabaseId(rl) {
  console.log("打开 https://dash.cloudflare.com/?to=/:account/workers/d1 选中助手的数据库，复制 Database ID（UUID）。");
  return askValidated(
    rl, "请粘贴 D1 数据库的 UUID", isDatabaseId,
    "请复制数据库自己的 UUID，包含四个连字符，格式为 8-4-4-4-12。",
  );
}

async function runSetup(args) {
  gatewayOption(args);
  console.log("=== V2Echo Cloudflare 通知助手 · 首次部署向导 ===\n");
  console.log("准备好 Cloudflare 账号。本机部署时在这台电脑的浏览器授权，远程终端可选择用其他设备授权。");
  console.log("本机需要 Node.js 和 npm。在含有 package.json 的目录运行 npm install 即可安装部署工具。");
  console.log("标有默认值时可直接按回车。部署目录里的 docs/deployment.md 有每一步的填写说明。");
  if (args.includes("--help") || args.includes("-h")) {
    printHelp();
    console.log("\n向导会依次选择账号、设置助手网址、创建或选择 D1 数据库、保存密钥，并在你确认后发布。");
    console.log("如果向导提示手动填写 Cloudflare Account ID，请从控制台复制。");
    printAccountIdHelp();
    return;
  }
  checkNodeVersion();
  ensureCfInstalled();

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await ensureAuth(rl);

    const deployPath = path.join(ROOT, "deployment.local.json");
    let config;
    if (existsSync(deployPath)) {
      const existing = buildDeploymentConfig(JSON.parse(readFileSync(deployPath, "utf8")));
      console.log(`\n检测到已有 deployment.local.json：`);
      console.log(`  Worker:   ${existing.workerName}`);
      console.log(`  Account:  ${existing.accountId}`);
      console.log(`  D1 UUID:  ${existing.databaseId}`);
      if (existing.domain) console.log(`  Domain:   ${existing.domain}`);
      if (await askYesNo(rl, "是否沿用此部署配置？")) config = existing;
    }

    if (!config) {
      const accountId = await pickAccountId(rl);
      console.log("\nWorker 是运行通知助手的云端服务，名称会出现在默认网址中。");
      const workerInput = await askValidated(
        rl, "Worker 名称（回车使用 v2echo-notifier-cf）", (value) => !value || WORKER_NAME_RE.test(value),
        "请用 1 至 63 个小写字母、数字或连字符，开头用字母或数字。",
      );
      const workerName = workerInput || "v2echo-notifier-cf";
      const domainInput = await askValidated(
        rl, "自定义域名（回车使用 Cloudflare 提供的 workers.dev 网址）", (value) => !value || DOMAIN_RE.test(value),
        "请填写已托管在此账号的纯域名，例如 notifier.example.com，或直接按回车。",
      );
      const databaseId = await pickDatabaseId(rl, accountId, workerName);
      config = buildDeploymentConfig({
        accountId,
        databaseId,
        workerName,
        domain: domainInput || undefined,
      });
      writeFileSync(deployPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
      console.log("\n已保存部署配置至 deployment.local.json（已在 .gitignore 中忽略）。");
    }

    const secretsPath = path.join(ROOT, "private", "secrets.env");
    const secrets = ensureSecretsFile(secretsPath);
    if (secrets.created) {
      console.log("\n已自动生成管理密钥与加密主密钥，并保存至 private/secrets.env（权限 0600）。");
      console.log("重要：请立即将 private/secrets.env 中的 ADMIN_TOKEN 和 NOTIFIER_KEY 备份到密码管理器。");
      console.log("     丢失 NOTIFIER_KEY 将无法解密已保存的 V2EX 凭据与历史数据。");
    } else if (!secrets.valid) {
      throw new Error(
        "已存在 private/secrets.env，但缺少有效的 ADMIN_TOKEN（>= 32 字符）或 NOTIFIER_KEY（64 位小写十六进制）。请修正后重试。",
      );
    } else {
      console.log("\n检测到已有 private/secrets.env，保留原密钥不覆盖。");
    }

    console.log("ADMIN_TOKEN 用来登录助手管理台，NOTIFIER_KEY 用来加密和解密已保存的凭据。");
    const uploadSecrets = await askYesNo(rl, "\n将这两个密钥随部署上传到自己的 Worker 吗？（首次部署请按回车）");

    const hasSourceBuild = existsSync(path.join(ROOT, "vite.config.ts"));
    console.log(
      !hasSourceBuild
        ? "\n即将执行：应用 D1 迁移 → 写入部署配置 → 发布预构建 Worker。"
        : "\n即将执行：应用 D1 迁移 → 构建产物 → 部署 Worker。",
    );
    console.log(`目标 Worker 为 ${config.workerName}，Cloudflare Account ID 为 ${config.accountId}。`);
    if (!(await askYesNo(rl, "确认开始部署？"))) {
      console.log("已停止发布。部署配置、密钥文件和已创建的 D1 数据库会保留，可在此目录重新运行 npm run setup。");
      return;
    }

    const accountEnv = { CLOUDFLARE_ACCOUNT_ID: config.accountId };
    checkPendingGatedMigrations(config.databaseId, config.accountId);
    if (!hasSourceBuild) preparePrebuilt(ROOT);
    config = await selectGateway(config, args, rl);
    runInteractive(cfBin, ["d1", "migrations", "apply", config.databaseId], { env: accountEnv });

    if (hasSourceBuild) runInteractive(npmBin, ["run", "build"]);
    patchWorkerConfigFile(ROOT, config, hasSourceBuild);

    const deployArgs = ["deploy", "--prebuilt", "--mode", "production"];
    if (uploadSecrets) {
      deployArgs.push("--secrets-file", secretsPath);
    }
    runInteractive(cfBin, deployArgs, { env: accountEnv });
    rememberGateway(deployPath, config);

    console.log("\n=== 部署完成 ===");
    console.log("接下来请完成网页端配置：");
    console.log(
      `1. 打开上方输出的 HTTPS 地址${config.domain ? `（https://${config.domain}）` : ""}。`,
    );
    console.log("2. 查看 private/secrets.env 中的 ADMIN_TOKEN 登录管理台。");
    console.log("3. 进入「设置 → 账号与凭据」添加 V2EX 账号（粘贴同一账号的 Cookie 与 PAT）。");
    console.log("4. 进入「设置 → 设备配对」生成二维码，在 V2Echo App 中扫码完成连接。");
    console.log("5. 在「概览」开启「通知服务」，并可发送测试通知验证送达。");
  } finally {
    rl.close();
  }
}

function readLocalPackageVersion() {
  const pkgPath = path.join(ROOT, "package.json");
  if (!existsSync(pkgPath)) return null;
  try {
    const version = String(JSON.parse(readFileSync(pkgPath, "utf8")).version ?? "").trim();
    return version ? version.replace(/^v/, "") : null;
  } catch {
    return null;
  }
}

async function runUpdate(args) {
  if (args.includes("--help") || args.includes("-h")) return printHelp();
  const requested = gatewayOption(args);
  checkNodeVersion();
  ensureCfInstalled();

  const deployPath = path.join(ROOT, "deployment.local.json");
  if (!existsSync(deployPath)) {
    throw new Error(
      "未找到 deployment.local.json。首次部署请先运行 npm run setup；若已有部署，请切回原部署目录后再执行 npm run update。",
    );
  }
  let config = buildDeploymentConfig(JSON.parse(readFileSync(deployPath, "utf8")));
  const accountEnv = { CLOUDFLARE_ACCOUNT_ID: config.accountId };
  const fromSource = args.includes("--from-source");
  const versionArg = args.find((arg) => !arg.startsWith("-"));
  const localVersion = readLocalPackageVersion();

  console.log(`=== 原地覆盖更新 V2Echo 通知助手（${config.workerName}）===`);
  console.log(
    `目标资源：Worker ${config.workerName} · D1 ${config.databaseId} · Account ${config.accountId}` +
      (config.domain ? ` · 域名 https://${config.domain}` : ""),
  );
  console.log(
    `更新方式：${fromSource ? "从本地源码重新构建后，" : "直接拉取官方预构建包，"}原地覆盖更新 Cloudflare 上已有同名 Worker（不会新建第二个 Worker，保留云端密钥、D1 数据与配对）。`,
  );

  if (fromSource && !existsSync(path.join(ROOT, "vite.config.ts"))) {
    throw new Error("当前目录不含源码构建文件，无法使用 --from-source；请直接运行 npm run update。");
  }
  const workDir = fromSource ? null : mkdtempSync(path.join(tmpdir(), "v2echo-notifier-update-"));
  const rl = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  try {
    if (rl) await ensureAuth(rl);
    const { tag, extractDir } = fromSource
      ? { tag: "本地源码", extractDir: ROOT }
      : await downloadAndExtractRelease(versionArg, workDir);
    const migrationsDir = path.join(extractDir, "migrations");
    if (!fromSource) preparePrebuilt(extractDir);
    checkPendingGatedMigrations(config.databaseId, config.accountId, migrationsDir);
    const manifest = path.join(extractDir, "release.json");
    const supportsGateway = fromSource || (existsSync(manifest) &&
      JSON.parse(readFileSync(manifest, "utf8")).supportsGateway === true);
    if (supportsGateway) {
      config = await selectGateway(config, args, rl);
    } else if (requested ?? config.gateway) {
      throw new Error("目标版本不支持 Gateway。请使用新版安装包，或明确指定 --skip-gateway。");
    } else {
      config.gateway = requested ?? config.gateway;
    }
    runInteractive(
      cfBin,
      ["d1", "migrations", "apply", config.databaseId, "--dir", migrationsDir],
      { cwd: extractDir, env: accountEnv },
    );
    if (fromSource) runInteractive(npmBin, ["run", "build"]);
    patchWorkerConfigFile(extractDir, config, fromSource);
    if (!fromSource) console.log(
      `\n即将使用官方预构建包 ${tag}${localVersion ? `（当前目录包版本 v${localVersion}）` : ""} 原地覆盖部署 Worker「${config.workerName}」…`,
    );
    runInteractive(cfBin, ["deploy", "--prebuilt", "--mode", "production"], {
      cwd: extractDir,
      env: accountEnv,
    });
    rememberGateway(deployPath, config);
    console.log(`\n已在 Cloudflare 原地覆盖更新 Worker「${config.workerName}」至 ${tag}。`);
    console.log("云端密钥（ADMIN_TOKEN / NOTIFIER_KEY）、D1 数据与设备配对均已保留；刷新管理台即可看到新版本。");
  } finally {
    rl?.close();
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  }
}

function printHelp() {
  console.log(
    "用法:\n" +
      "  npm run setup                         交互式首次部署（登录 Cloudflare、创建/绑定 D1、生成密钥、建表并发布）\n" +
      "  npm run update                        从 GitHub Releases 下载最新预构建正式版、校验 SHA-256 并完成更新\n" +
      "  npm run update -- v1.0.0              更新或锁定到指定的官方发布版本\n" +
      "  npm run update -- --from-source       在源码目录内从本地源码重新构建并发布（开发者用）\n" +
      "  setup / update 均可在 -- 后加 --gateway 重新检查并授权免费版，或 --skip-gateway 不绑定（不取消已有订阅）。\n",
  );
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command === "setup") {
      await runSetup(rest);
    } else if (command === "update") {
      await runUpdate(rest);
    } else if (!command || command === "-h" || command === "--help") {
      printHelp();
    } else {
      console.error(`未知子命令：${command}`);
      printHelp();
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`\n错误：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
