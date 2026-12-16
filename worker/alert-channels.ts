/* eslint-disable no-control-regex -- Channel URLs, headers, and email addresses must reject control bytes. */
import type {
  AlertChannelKind,
  AlertChannelsStatus,
  AlertChannelTestResult,
  AlertDispatchSummary,
  EmailAlertProvider,
  MailgunRegion,
} from "../shared/alert-contracts";
import type { Database } from "./db";
import { HttpProxyRequestError } from "./http-proxy";
import { open, seal, storageReady } from "./notifier/crypto";
import { USER_AGENT } from "./notifier/http";
import type { Env } from "./types";

const PURPOSE = "alert-channels";
const TEST_COOLDOWN_MS = 10_000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ALERT_RESPONSE_BYTES = 4096;
const DEFAULT_TELEGRAM_API_BASE = "https://api.telegram.org";

export const ALERT_CHANNELS: readonly AlertChannelKind[] = [
  "webhook",
  "telegram",
  "email",
];

const FORBIDDEN_WEBHOOK_HEADERS = new Set([
  "host",
  "cookie",
  "content-type",
  "content-length",
  "transfer-encoding",
  "connection",
  "proxy-authorization",
  "upgrade",
  "te",
  "trailer",
  "keep-alive",
]);

const EMAIL_PROVIDERS: readonly EmailAlertProvider[] = [
  "resend",
  "mailgun",
  "brevo",
];
const EMAIL_PROVIDER_LABELS: Record<EmailAlertProvider, string> = {
  resend: "Resend",
  mailgun: "Mailgun",
  brevo: "Brevo",
};

export interface WebhookChannelConfig {
  url: string;
  header_name: string;
  header_value: string;
  use_proxy: boolean;
}

export interface TelegramChannelConfig {
  bot_token: string;
  chat_id: string;
  api_base: string;
  use_proxy: boolean;
}

export interface EmailChannelConfig {
  provider: EmailAlertProvider;
  api_key: string;
  from: string;
  to: string;
  domain: string;
  region: MailgunRegion;
  use_proxy: boolean;
}

export interface StoredAlertConfigs {
  webhook?: WebhookChannelConfig;
  telegram?: TelegramChannelConfig;
  email?: EmailChannelConfig;
}

export interface AlertMessagePayload {
  accountId: number;
  username: string;
  reason: string;
  occurredAt: number;
  isTest: boolean;
}

export interface AlertDeliveryOutcome {
  ok: boolean;
  retryable: boolean;
  http_status: number | null;
  via_proxy: boolean;
  proxy_fallback: boolean;
  message: string;
}

interface StoredRow {
  webhook_enabled: number;
  telegram_enabled: number;
  email_enabled: number;
  webhook_use_proxy: number;
  telegram_use_proxy: number;
  email_use_proxy: number;
  webhook_summary: string;
  telegram_summary: string;
  email_summary: string;
  webhook_test_at: number;
  telegram_test_at: number;
  email_test_at: number;
  payload: string;
  updated_at: number;
}

export class AlertChannelError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly retryAt = 0,
  ) {
    super(message);
  }
}

const readRow = (db: Database) =>
  db.one<StoredRow>("SELECT * FROM alert_channels WHERE id=1");

function isChannelKind(value: unknown): value is AlertChannelKind {
  return (
    typeof value === "string" &&
    (ALERT_CHANNELS as readonly string[]).includes(value)
  );
}

function isPrivateIPv4(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255))
    return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function parseIPv6Groups(raw: string): number[] | null {
  let input = raw.toLowerCase();
  if (input.includes("%")) return null;
  const ipv4Match = input.match(/:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return null;
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    input = `${input.slice(0, ipv4Match.index)}:${hi}:${lo}`;
  }
  const halves = input.split("::");
  if (halves.length > 2) return null;
  const parsePart = (part: string) =>
    part === ""
      ? []
      : part.split(":").map((g) => {
          if (!/^[0-9a-f]{1,4}$/.test(g)) return NaN;
          return parseInt(g, 16);
        });
  const left = parsePart(halves[0]!);
  const right = halves.length === 2 ? parsePart(halves[1]!) : [];
  if (left.some(Number.isNaN) || right.some(Number.isNaN)) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function isAllowedPublicHost(hostname: string): boolean {
  const unwrapped = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!unwrapped || unwrapped.includes("..")) return false;
  const bare = unwrapped.endsWith(".") ? unwrapped.slice(0, -1) : unwrapped;
  if (!bare) return false;
  if (
    bare === "localhost" ||
    bare.endsWith(".localhost") ||
    bare.endsWith(".local") ||
    bare.endsWith(".internal") ||
    bare.endsWith(".arpa")
  )
    return false;

  const ipv4 = bare.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    return !isPrivateIPv4(
      Number(ipv4[1]),
      Number(ipv4[2]),
      Number(ipv4[3]),
      Number(ipv4[4]),
    );
  }

  if (bare.includes(":")) {
    const groups = parseIPv6Groups(bare);
    if (!groups) return false;
    const g0 = groups[0]!;
    const g1 = groups[1]!;
    const g2 = groups[2]!;
    // Only allow global unicast 2000::/3, excluding special-purpose prefixes:
    // 2001:0::/32 (Teredo), 2001:2::/48 (benchmarking), 2001:10::/28 & 2001:20::/28 (ORCHID/v2),
    // 2001:db8::/32 (docs), and 2002::/16 (6to4).
    if ((g0 & 0xe000) !== 0x2000) return false;
    if (
      g0 === 0x2001 &&
      (g1 === 0x0000 ||
        (g1 === 0x0002 && g2 === 0x0000) ||
        (g1 & 0xfff0) === 0x0010 ||
        (g1 & 0xfff0) === 0x0020 ||
        g1 === 0x0db8)
    )
      return false;
    if (g0 === 0x2002) return false;
    return true;
  }

  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(
    bare,
  );
}

export function parseSafeHttpsUrl(
  raw: unknown,
  label: string,
  allowPathAndQuery: boolean,
): { href: string; host: string; origin: string } {
  if (typeof raw !== "string")
    throw new AlertChannelError(`请填写有效的 ${label}`);
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\x00-\x20\x7f]/.test(trimmed))
    throw new AlertChannelError(`${label}格式无效`);
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new AlertChannelError(`${label}必须为合法的 https:// 地址`);
  }
  if (
    url.protocol !== "https:" ||
    !url.hostname ||
    url.username ||
    url.password ||
    (url.port !== "" && (Number(url.port) < 1 || Number(url.port) > 65535))
  )
    throw new AlertChannelError(`${label}仅支持不含账号密码的 https:// 地址`);
  if (
    !allowPathAndQuery &&
    (!["", "/"].includes(url.pathname) || url.search || url.hash)
  )
    throw new AlertChannelError(`${label}仅允许填写 https://主机[:端口]，不能包含路径或参数`);
  if (!isAllowedPublicHost(url.hostname))
    throw new AlertChannelError(`${label}不能指向本机、内网或保留地址`);
  return {
    href: allowPathAndQuery ? url.href : url.origin,
    host: url.host.toLowerCase(),
    origin: url.origin,
  };
}

function parsePlainEmail(raw: unknown, label: string): string {
  if (typeof raw !== "string") throw new AlertChannelError(`请填写有效的${label}`);
  const value = raw.trim();
  if (
    !value ||
    value.length > 254 ||
    /[\x00-\x20\x7f]/.test(value) ||
    !/^[^\s@<>",;:()[\]\\]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(
      value,
    )
  )
    throw new AlertChannelError(`${label}格式无效`);
  return value;
}

function parseFromEmail(raw: unknown): { formatted: string; name?: string; email: string } {
  if (typeof raw !== "string") throw new AlertChannelError("请填写发件人邮箱");
  const value = raw.trim();
  if (!value || value.length > 256 || /[\r\n\x00-\x1f\x7f]/.test(value))
    throw new AlertChannelError("发件人邮箱格式无效");
  const bracket = value.match(/^([^<>]+)<([^<>]+)>$/);
  if (bracket) {
    const name = bracket[1]!.trim();
    const email = parsePlainEmail(bracket[2]!, "发件人邮箱");
    if (!name || name.length > 100)
      throw new AlertChannelError("发件人显示名称长度无效");
    return { formatted: `${name} <${email}>`, name, email };
  }
  const email = parsePlainEmail(value, "发件人邮箱");
  return { formatted: email, email };
}

function parseDomain(raw: unknown): string {
  if (typeof raw !== "string") throw new AlertChannelError("请填写 Mailgun 发信域名");
  const value = raw.trim().toLowerCase();
  if (
    !value ||
    value.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      value,
    )
  )
    throw new AlertChannelError("Mailgun 发信域名格式无效");
  return value;
}

function parseHeaderName(raw: unknown): string {
  if (raw === undefined || raw === "") return "Authorization";
  if (typeof raw !== "string") throw new AlertChannelError("Webhook 请求头名称格式无效");
  const value = raw.trim();
  if (!value) return "Authorization";
  if (
    value.length > 64 ||
    !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(value) ||
    FORBIDDEN_WEBHOOK_HEADERS.has(value.toLowerCase())
  )
    throw new AlertChannelError("Webhook 请求头名称无效或受保护");
  return value;
}

function parseSecretText(
  raw: unknown,
  label: string,
  maxLen: number,
  allowSpaces = false,
): string {
  if (typeof raw !== "string") throw new AlertChannelError(`${label}格式无效`);
  const value = raw.trim();
  if (value.length > maxLen)
    throw new AlertChannelError(`${label}超出长度限制`);
  const pattern = allowSpaces ? /^[\x20-\x7e]*$/ : /^[\x21-\x7e]*$/;
  if (!pattern.test(value))
    throw new AlertChannelError(`${label}仅支持可见 ASCII 字符`);
  return value;
}

type CipherEnvelope = Partial<Record<AlertChannelKind, string>>;

function parseEnvelope(payload: string): { envelope: CipherEnvelope; legacy: boolean } {
  if (!payload) return { envelope: {}, legacy: false };
  if (payload.startsWith("{")) {
    try {
      const parsed = JSON.parse(payload) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("invalid");
      const envelope: CipherEnvelope = {};
      for (const ch of ALERT_CHANNELS) {
        if (typeof parsed[ch] === "string" && parsed[ch]) {
          envelope[ch] = parsed[ch] as string;
        }
      }
      return { envelope, legacy: false };
    } catch {
      throw new AlertChannelError(
        "告警配置密文结构已损坏，请重新保存渠道配置",
        409,
      );
    }
  }
  return { envelope: {}, legacy: true };
}

function serializeEnvelope(envelope: CipherEnvelope): string {
  const clean: CipherEnvelope = {};
  for (const ch of ALERT_CHANNELS) {
    if (envelope[ch]) clean[ch] = envelope[ch];
  }
  return Object.keys(clean).length ? JSON.stringify(clean) : "";
}

async function decryptSingleChannel<K extends AlertChannelKind>(
  row: StoredRow,
  channel: K,
  env: Env,
): Promise<StoredAlertConfigs[K] | undefined> {
  if (!row.payload) return undefined;
  const { envelope, legacy } = parseEnvelope(row.payload);
  if (!legacy) {
    const sealed = envelope[channel];
    if (!sealed) return undefined;
    try {
      const parsed = await open<StoredAlertConfigs[K]>(
        env,
        `${PURPOSE}:${channel}`,
        sealed,
        16384,
      );
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("corrupt");
      return parsed;
    } catch {
      throw new AlertChannelError(
        "告警配置无法解密，请恢复原 NOTIFIER_KEY 或重新保存该渠道配置",
        409,
      );
    }
  }
  // Legacy single-blob fallback
  try {
    const parsed = await open<StoredAlertConfigs>(env, PURPOSE, row.payload, 32768);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("corrupt");
    return parsed[channel];
  } catch {
    throw new AlertChannelError(
      "告警配置无法解密，请恢复原 NOTIFIER_KEY 或重新保存渠道配置",
      409,
    );
  }
}

export async function readAlertChannelsRow(db: Database): Promise<StoredRow> {
  return readRow(db);
}

export async function loadAlertChannelConfig<K extends AlertChannelKind>(
  row: StoredRow,
  channel: K,
  env: Env,
): Promise<StoredAlertConfigs[K] | undefined> {
  return decryptSingleChannel(row, channel, env);
}

export async function loadAlertConfigs(
  db: Database,
  env: Env,
): Promise<{ row: StoredRow; configs: StoredAlertConfigs }> {
  const row = await readRow(db);
  const configs: StoredAlertConfigs = {};
  for (const ch of ALERT_CHANNELS) {
    const cfg = await decryptSingleChannel(row, ch, env);
    if (cfg) (configs as Record<string, unknown>)[ch] = cfg;
  }
  return { row, configs };
}

function resolveWebhook(
  input: Record<string, unknown>,
  saved: WebhookChannelConfig | undefined,
  defaultUseProxy: boolean,
): { config: WebhookChannelConfig; summary: string } {
  const allowed = [
    "channel",
    "enabled",
    "remove",
    "url",
    "header_name",
    "header_value",
    "clear_header_value",
    "use_proxy",
  ];
  if (Object.keys(input).some((k) => !allowed.includes(k)))
    throw new AlertChannelError("Webhook 配置包含未知字段");
  if (
    input.clear_header_value !== undefined &&
    typeof input.clear_header_value !== "boolean"
  )
    throw new AlertChannelError("清除认证头参数无效");
  if (input.use_proxy !== undefined && typeof input.use_proxy !== "boolean")
    throw new AlertChannelError("代理选项须为布尔值");

  const rawUrl = typeof input.url === "string" ? input.url.trim() : "";
  if (input.url !== undefined && typeof input.url !== "string")
    throw new AlertChannelError("Webhook 地址格式无效");

  let nextUrl: string;
  let host: string;
  let urlChanged = false;
  if (rawUrl) {
    const parsed = parseSafeHttpsUrl(rawUrl, "Webhook 地址", true);
    nextUrl = parsed.href;
    host = parsed.host;
    urlChanged = Boolean(saved?.url && saved.url !== nextUrl);
  } else {
    if (!saved?.url) throw new AlertChannelError("请填写 Webhook 地址");
    const parsed = parseSafeHttpsUrl(saved.url, "Webhook 地址", true);
    nextUrl = parsed.href;
    host = parsed.host;
  }

  const headerName =
    input.header_name !== undefined
      ? parseHeaderName(input.header_name)
      : saved?.header_name || "Authorization";

  const clearHeader = input.clear_header_value === true;
  const rawHeaderValue =
    input.header_value !== undefined
      ? parseSecretText(input.header_value, "Webhook 认证头值", 1024, true)
      : "";
  if (clearHeader && rawHeaderValue)
    throw new AlertChannelError("清除认证头时不能同时填写新的认证头值");

  let headerValue: string;
  if (clearHeader) {
    headerValue = "";
  } else if (rawHeaderValue) {
    headerValue = rawHeaderValue;
  } else if (urlChanged && saved?.header_value) {
    throw new AlertChannelError(
      "修改 Webhook 地址时须重新填写认证头，或勾选移除认证头",
    );
  } else {
    headerValue = saved?.header_value ?? "";
  }

  const useProxy =
    input.use_proxy !== undefined ? input.use_proxy : (saved?.use_proxy ?? defaultUseProxy);

  return {
    config: {
      url: nextUrl,
      header_name: headerName,
      header_value: headerValue,
      use_proxy: useProxy,
    },
    summary: host,
  };
}

function resolveTelegram(
  input: Record<string, unknown>,
  saved: TelegramChannelConfig | undefined,
  defaultUseProxy: boolean,
): { config: TelegramChannelConfig; summary: string } {
  const allowed = [
    "channel",
    "enabled",
    "remove",
    "bot_token",
    "chat_id",
    "api_base",
    "use_proxy",
  ];
  if (Object.keys(input).some((k) => !allowed.includes(k)))
    throw new AlertChannelError("Telegram 配置包含未知字段");
  if (input.use_proxy !== undefined && typeof input.use_proxy !== "boolean")
    throw new AlertChannelError("代理选项须为布尔值");

  const prevBase = saved?.api_base || DEFAULT_TELEGRAM_API_BASE;
  let apiBase = prevBase;
  if (input.api_base !== undefined) {
    if (typeof input.api_base !== "string")
      throw new AlertChannelError("Telegram API 地址格式无效");
    const trimmed = input.api_base.trim();
    apiBase = trimmed
      ? parseSafeHttpsUrl(trimmed, "Telegram API 地址", false).origin
      : DEFAULT_TELEGRAM_API_BASE;
  }
  const apiBaseChanged = Boolean(saved?.bot_token && apiBase !== prevBase);

  const rawToken =
    input.bot_token !== undefined
      ? parseSecretText(input.bot_token, "Bot Token", 256)
      : "";
  let botToken: string;
  if (rawToken) {
    if (!/^\d{5,20}:[A-Za-z0-9_-]{20,128}$/.test(rawToken))
      throw new AlertChannelError("Telegram Bot Token 格式无效");
    botToken = rawToken;
  } else if (apiBaseChanged) {
    throw new AlertChannelError("修改 Telegram API 地址时须重新填写 Bot Token");
  } else if (saved?.bot_token) {
    botToken = saved.bot_token;
  } else {
    throw new AlertChannelError("请填写 Telegram Bot Token");
  }

  const rawChat =
    input.chat_id !== undefined
      ? typeof input.chat_id === "string"
        ? input.chat_id.trim()
        : null
      : (saved?.chat_id ?? "");
  if (
    rawChat === null ||
    !rawChat ||
    !/^(?:-?\d{1,20}|@[A-Za-z0-9_]{5,64})$/.test(rawChat)
  )
    throw new AlertChannelError("Telegram Chat ID 须为数字 ID 或 @用户名/频道名");

  const useProxy =
    input.use_proxy !== undefined ? input.use_proxy : (saved?.use_proxy ?? defaultUseProxy);

  return {
    config: {
      bot_token: botToken,
      chat_id: rawChat,
      api_base: apiBase,
      use_proxy: useProxy,
    },
    summary: rawChat,
  };
}

function resolveEmail(
  input: Record<string, unknown>,
  saved: EmailChannelConfig | undefined,
  defaultUseProxy: boolean,
): { config: EmailChannelConfig; summary: string } {
  const allowed = [
    "channel",
    "enabled",
    "remove",
    "provider",
    "api_key",
    "from",
    "to",
    "domain",
    "region",
    "use_proxy",
  ];
  if (Object.keys(input).some((k) => !allowed.includes(k)))
    throw new AlertChannelError("邮件配置包含未知字段");
  if (input.use_proxy !== undefined && typeof input.use_proxy !== "boolean")
    throw new AlertChannelError("代理选项须为布尔值");

  const rawProvider =
    input.provider !== undefined ? input.provider : (saved?.provider ?? "resend");
  if (
    typeof rawProvider !== "string" ||
    !(EMAIL_PROVIDERS as readonly string[]).includes(rawProvider)
  )
    throw new AlertChannelError("邮件服务商仅支持 resend、mailgun 或 brevo");
  const provider = rawProvider as EmailAlertProvider;

  const rawRegion =
    input.region !== undefined ? input.region : (saved?.region ?? "us");
  if (rawRegion !== "us" && rawRegion !== "eu")
    throw new AlertChannelError("Mailgun 区域仅支持 us 或 eu");
  const region: MailgunRegion = provider === "mailgun" ? rawRegion : "us";

  const destinationChanged = Boolean(
    saved?.api_key &&
      (provider !== saved.provider ||
        (provider === "mailgun" && region !== saved.region)),
  );

  const rawKey =
    input.api_key !== undefined
      ? parseSecretText(input.api_key, "邮件 API Key", 512)
      : "";
  let apiKey: string;
  if (rawKey) {
    apiKey = rawKey;
  } else if (destinationChanged) {
    throw new AlertChannelError("更换邮件服务商或区域时须重新填写 API Key");
  } else if (saved?.api_key) {
    apiKey = saved.api_key;
  } else {
    throw new AlertChannelError("请填写邮件服务商 API Key");
  }

  const fromParsed = parseFromEmail(
    input.from !== undefined ? input.from : saved?.from,
  );
  const to = parsePlainEmail(
    input.to !== undefined ? input.to : saved?.to,
    "收件人邮箱",
  );
  const domain =
    provider === "mailgun"
      ? parseDomain(input.domain !== undefined ? input.domain : saved?.domain)
      : "";

  const useProxy =
    input.use_proxy !== undefined ? input.use_proxy : (saved?.use_proxy ?? defaultUseProxy);

  return {
    config: {
      provider,
      api_key: apiKey,
      from: fromParsed.formatted,
      to,
      domain,
      region,
      use_proxy: useProxy,
    },
    summary: `${EMAIL_PROVIDER_LABELS[provider]} · ${to}`,
  };
}

async function latestDispatches(
  db: Database,
): Promise<Partial<Record<AlertChannelKind, AlertDispatchSummary>>> {
  const rows = await db.all<{
    channel: AlertChannelKind;
    status: AlertDispatchSummary["status"];
    updated_at: number;
    http_status: number | null;
    last_error: string;
    username: string;
  }>(
    `SELECT d.channel,d.status,d.updated_at,d.http_status,d.last_error,d.username
     FROM alert_dispatches d
     WHERE d.id=(SELECT id FROM alert_dispatches d2 WHERE d2.channel=d.channel ORDER BY d2.updated_at DESC,d2.created_at DESC,d2.id DESC LIMIT 1)`,
  );
  const out: Partial<Record<AlertChannelKind, AlertDispatchSummary>> = {};
  for (const row of rows) {
    if (!out[row.channel]) {
      out[row.channel] = {
        status: row.status,
        updated_at: row.updated_at,
        http_status: row.http_status,
        last_error: row.last_error,
        username: row.username,
      };
    }
  }
  return out;
}

export async function alertChannelsStatus(
  db: Database,
  env: Env,
): Promise<AlertChannelsStatus> {
  const [row, dispatches] = await Promise.all([readRow(db), latestDispatches(db)]);
  const configs: StoredAlertConfigs = {};
  if (row.payload && storageReady(env)) {
    for (const ch of ALERT_CHANNELS) {
      try {
        const cfg = await decryptSingleChannel(row, ch, env);
        if (cfg) (configs as Record<string, unknown>)[ch] = cfg;
      } catch {
        // Isolate a single undecryptable channel so healthy channels remain visible.
      }
    }
  }
  return {
    encryption_ready: storageReady(env),
    updated_at: row.updated_at,
    webhook: {
      configured: Boolean(configs.webhook?.url || row.webhook_summary),
      enabled: Boolean(row.webhook_enabled),
      use_proxy: Boolean(row.webhook_use_proxy),
      summary: row.webhook_summary,
      header_name: configs.webhook?.header_name || "Authorization",
      has_header_value: Boolean(configs.webhook?.header_value),
      last_dispatch: dispatches.webhook ?? null,
    },
    telegram: {
      configured: Boolean(configs.telegram?.bot_token || row.telegram_summary),
      enabled: Boolean(row.telegram_enabled),
      use_proxy: Boolean(row.telegram_use_proxy),
      summary: row.telegram_summary,
      chat_id: configs.telegram?.chat_id || row.telegram_summary,
      api_base: configs.telegram?.api_base || DEFAULT_TELEGRAM_API_BASE,
      has_bot_token: Boolean(configs.telegram?.bot_token),
      last_dispatch: dispatches.telegram ?? null,
    },
    email: {
      configured: Boolean(configs.email?.api_key || row.email_summary),
      enabled: Boolean(row.email_enabled),
      use_proxy: Boolean(row.email_use_proxy),
      summary: row.email_summary,
      provider: configs.email?.provider ?? "resend",
      from: configs.email?.from ?? "",
      to: configs.email?.to ?? "",
      domain: configs.email?.domain ?? "",
      region: configs.email?.region ?? "us",
      has_api_key: Boolean(configs.email?.api_key),
      last_dispatch: dispatches.email ?? null,
    },
  };
}

export async function updateAlertChannel(
  db: Database,
  env: Env,
  input: unknown,
  now = Date.now(),
): Promise<AlertChannelsStatus> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new AlertChannelError("告警渠道参数无效");
  const data = input as Record<string, unknown>;
  if (!isChannelKind(data.channel))
    throw new AlertChannelError("告警渠道类型无效");
  if (data.enabled !== undefined && typeof data.enabled !== "boolean")
    throw new AlertChannelError("启用状态须为布尔值");
  if (data.remove !== undefined && typeof data.remove !== "boolean")
    throw new AlertChannelError("清除参数须为布尔值");

  const channel = data.channel;
  const row = await readRow(db);

  if (data.remove === true) {
    if (data.enabled === true)
      throw new AlertChannelError("清除渠道配置时需要同时停用");
    const othersExist = ALERT_CHANNELS.some(
      (k) => k !== channel && Boolean(row[`${k}_summary` as const]),
    );
    let nextPayload = "";
    if (row.payload) {
      const { envelope, legacy } = parseEnvelope(row.payload);
      if (!legacy) {
        delete envelope[channel];
        nextPayload = serializeEnvelope(envelope);
      } else if (!storageReady(env)) {
        if (othersExist)
          throw new AlertChannelError("请先配置有效的 NOTIFIER_KEY 加密密钥", 503);
      } else {
        try {
          const legacyConfigs = await open<StoredAlertConfigs>(
            env,
            PURPOSE,
            row.payload,
            32768,
          );
          const migrated: CipherEnvelope = {};
          for (const k of ALERT_CHANNELS) {
            if (k !== channel && legacyConfigs?.[k]) {
              migrated[k] = await seal(env, `${PURPOSE}:${k}`, legacyConfigs[k]);
            }
          }
          nextPayload = serializeEnvelope(migrated);
        } catch {
          if (othersExist)
            throw new AlertChannelError(
              "告警配置无法解密，请恢复原 NOTIFIER_KEY 后再操作",
              409,
            );
        }
      }
    }
    const updated = await db.run(
      `UPDATE alert_channels SET ${channel}_enabled=0,${channel}_use_proxy=0,${channel}_summary='',payload=?,updated_at=? WHERE id=1 AND payload=? AND updated_at=?`,
      nextPayload,
      now,
      row.payload,
      row.updated_at,
    );
    if (!updated.meta.changes)
      throw new AlertChannelError("告警配置已变更，请刷新后重试", 409);
    await db.run(
      "UPDATE alert_dispatches SET status='cancelled',last_error='告警渠道已清除',updated_at=? WHERE channel=? AND status='pending'",
      now,
      channel,
    );
    return alertChannelsStatus(db, env);
  }

  if (!storageReady(env))
    throw new AlertChannelError("请先配置有效的 NOTIFIER_KEY 加密密钥", 503);

  const { envelope, legacy } = parseEnvelope(row.payload);
  let nextEnvelope: CipherEnvelope = { ...envelope };
  let existing: StoredAlertConfigs[typeof channel] | undefined;
  let existingCorrupt = false;
  if (legacy) {
    try {
      const legacyConfigs = await open<StoredAlertConfigs>(env, PURPOSE, row.payload, 32768);
      for (const k of ALERT_CHANNELS) {
        if (legacyConfigs?.[k]) {
          nextEnvelope[k] = await seal(env, `${PURPOSE}:${k}`, legacyConfigs[k]);
        }
      }
      existing = legacyConfigs?.[channel];
    } catch {
      const othersExist = ALERT_CHANNELS.some(
        (k) => k !== channel && Boolean(row[`${k}_summary` as const]),
      );
      if (othersExist)
        throw new AlertChannelError(
          "告警配置无法解密，请恢复原 NOTIFIER_KEY 后再操作",
          409,
        );
      existingCorrupt = true;
    }
  } else if (envelope[channel]) {
    try {
      existing = await decryptSingleChannel(row, channel, env);
    } catch {
      existingCorrupt = true;
    }
  }

  const currentEnabled = Boolean(row[`${channel}_enabled` as const]);
  const currentUseProxy = Boolean(row[`${channel}_use_proxy` as const]);

  const onlyToggle = Object.keys(data).every((k) =>
    ["channel", "enabled", "use_proxy"].includes(k),
  );
  if (onlyToggle && data.enabled !== undefined && !existing) {
    if (data.enabled) {
      if (existingCorrupt)
        throw new AlertChannelError(
          "告警配置无法解密，请恢复原 NOTIFIER_KEY 或重新保存该渠道配置",
          409,
        );
      throw new AlertChannelError("请先保存该告警渠道配置后再启用");
    }
    const updated = await db.run(
      `UPDATE alert_channels SET ${channel}_enabled=0,updated_at=? WHERE id=1 AND payload=? AND updated_at=?`,
      now,
      row.payload,
      row.updated_at,
    );
    if (!updated.meta.changes)
      throw new AlertChannelError("告警配置已变更，请刷新后重试", 409);
    return alertChannelsStatus(db, env);
  }

  const nextEnabled = data.enabled !== undefined ? data.enabled : currentEnabled;
  let summary = row[`${channel}_summary` as const];
  let nextUseProxy = currentUseProxy;
  let resolvedConfig:
    | WebhookChannelConfig
    | TelegramChannelConfig
    | EmailChannelConfig;

  try {
    if (channel === "webhook") {
      const resolved = resolveWebhook(
        data,
        existing as WebhookChannelConfig | undefined,
        currentUseProxy,
      );
      resolvedConfig = resolved.config;
      summary = resolved.summary;
      nextUseProxy = resolved.config.use_proxy;
    } else if (channel === "telegram") {
      const resolved = resolveTelegram(
        data,
        existing as TelegramChannelConfig | undefined,
        currentUseProxy,
      );
      resolvedConfig = resolved.config;
      summary = resolved.summary;
      nextUseProxy = resolved.config.use_proxy;
    } else {
      const resolved = resolveEmail(
        data,
        existing as EmailChannelConfig | undefined,
        currentUseProxy,
      );
      resolvedConfig = resolved.config;
      summary = resolved.summary;
      nextUseProxy = resolved.config.use_proxy;
    }
  } catch (error) {
    if (existingCorrupt) {
      throw new AlertChannelError(
        "当前渠道配置无法解密，请恢复原 NOTIFIER_KEY 或重新填写完整配置",
        409,
      );
    }
    throw error;
  }

  nextEnvelope[channel] = await seal(env, `${PURPOSE}:${channel}`, resolvedConfig);
  const sealed = serializeEnvelope(nextEnvelope);
  const updated = await db.run(
    `UPDATE alert_channels SET ${channel}_enabled=?,${channel}_use_proxy=?,${channel}_summary=?,payload=?,updated_at=? WHERE id=1 AND payload=? AND updated_at=?`,
    Number(nextEnabled),
    Number(nextUseProxy),
    summary,
    sealed,
    now,
    row.payload,
    row.updated_at,
  );
  if (!updated.meta.changes)
    throw new AlertChannelError("告警配置已变更，请刷新后重试", 409);
  return alertChannelsStatus(db, env);
}

function beijingTime(timestamp: number): string {
  return (
    new Date(timestamp + 8 * 3600000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ") + "（北京时间）"
  );
}

export function formatAlertContent(payload: AlertMessagePayload): {
  title: string;
  text: string;
  occurredIso: string;
} {
  const accountLabel = payload.username ? `@${payload.username}` : `账号 #${payload.accountId}`;
  const prefix = payload.isTest ? "[测试] " : "";
  const title = `${prefix}[V2Echo 通知助手] ${accountLabel} 访问凭据已失效`;
  const occurredIso = new Date(payload.occurredAt).toISOString();
  const timeText = beijingTime(payload.occurredAt);
  const text = payload.isTest
    ? `${title}\n\n这是一条外部告警渠道测试消息，当前账号凭据未受影响。\n账号：${accountLabel}\n时间：${timeText}`
    : `${title}\n\n账号：${accountLabel}\n原因：${payload.reason || "V2EX Cookie 或 PAT 已失效"}\n时间：${timeText}\n处理：该账号的自动检查与推送已暂停，请登录通知助手管理台更新 Cookie 或 PAT。`;
  return { title, text, occurredIso };
}

async function readBoundedText(response: Response, limit: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > limit) {
        const remaining = limit - (total - part.value.byteLength);
        if (remaining > 0)
          text += decoder.decode(part.value.subarray(0, remaining), { stream: true });
        await reader.cancel();
        break;
      }
      text += decoder.decode(part.value, { stream: true });
    }
    return text + decoder.decode();
  } catch {
    return "";
  } finally {
    reader.releaseLock();
  }
}

export async function sendAlertMessage(
  channel: "webhook",
  config: WebhookChannelConfig,
  payload: AlertMessagePayload,
  env: Env,
): Promise<AlertDeliveryOutcome>;
export async function sendAlertMessage(
  channel: "telegram",
  config: TelegramChannelConfig,
  payload: AlertMessagePayload,
  env: Env,
): Promise<AlertDeliveryOutcome>;
export async function sendAlertMessage(
  channel: "email",
  config: EmailChannelConfig,
  payload: AlertMessagePayload,
  env: Env,
): Promise<AlertDeliveryOutcome>;
export async function sendAlertMessage(
  channel: AlertChannelKind,
  config: WebhookChannelConfig | TelegramChannelConfig | EmailChannelConfig,
  payload: AlertMessagePayload,
  env: Env,
): Promise<AlertDeliveryOutcome> {
  const { title, text, occurredIso } = formatAlertContent(payload);
  let targetUrl: string;
  let headers: Record<string, string>;
  let body: string;

  try {
    if (channel === "webhook") {
      const cfg = config as WebhookChannelConfig;
      const safe = parseSafeHttpsUrl(cfg.url, "Webhook 地址", true);
      targetUrl = safe.href;
      headers = {
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
      };
      if (cfg.header_value) {
        if (!/^[\x20-\x7e]*$/.test(cfg.header_value))
          throw new AlertChannelError("Webhook 认证头值仅支持可见 ASCII 字符");
        headers[cfg.header_name || "Authorization"] = cfg.header_value;
      }
      body = JSON.stringify({
        event: "credentials_expired",
        severity: "warning",
        account: {
          username: payload.username,
          id: payload.accountId,
        },
        title,
        message: text,
        reason: payload.reason,
        occurred_at: occurredIso,
        test: payload.isTest,
      });
    } else if (channel === "telegram") {
      const cfg = config as TelegramChannelConfig;
      const base = parseSafeHttpsUrl(
        cfg.api_base || DEFAULT_TELEGRAM_API_BASE,
        "Telegram API 地址",
        false,
      ).origin;
      targetUrl = `${base}/bot${cfg.bot_token}/sendMessage`;
      headers = {
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
      };
      body = JSON.stringify({
        chat_id: cfg.chat_id,
        text,
        disable_web_page_preview: true,
      });
    } else {
      const cfg = config as EmailChannelConfig;
      if (!/^[\x21-\x7e]+$/.test(cfg.api_key))
        throw new AlertChannelError("邮件 API Key 仅支持可见 ASCII 字符");
      if (cfg.provider === "resend") {
        targetUrl = "https://api.resend.com/emails";
        headers = {
          Authorization: `Bearer ${cfg.api_key}`,
          "Content-Type": "application/json",
          "User-Agent": USER_AGENT,
        };
        body = JSON.stringify({
          from: cfg.from,
          to: [cfg.to],
          subject: title,
          text,
        });
      } else if (cfg.provider === "mailgun") {
        const host = cfg.region === "eu" ? "api.eu.mailgun.net" : "api.mailgun.net";
        targetUrl = `https://${host}/v3/${cfg.domain}/messages`;
        headers = {
          Authorization: `Basic ${btoa(`api:${cfg.api_key}`)}`,
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT,
        };
        body = new URLSearchParams({
          from: cfg.from,
          to: cfg.to,
          subject: title,
          text,
        }).toString();
      } else {
        targetUrl = "https://api.brevo.com/v3/smtp/email";
        const parsedFrom = parseFromEmail(cfg.from);
        headers = {
          "api-key": cfg.api_key,
          "Content-Type": "application/json",
          "User-Agent": USER_AGENT,
        };
        body = JSON.stringify({
          sender: parsedFrom.name
            ? { name: parsedFrom.name, email: parsedFrom.email }
            : { email: parsedFrom.email },
          to: [{ email: cfg.to }],
          subject: title,
          textContent: text,
        });
      }
    }
  } catch (error) {
    return {
      ok: false,
      retryable: false,
      http_status: null,
      via_proxy: false,
      proxy_fallback: false,
      message:
        error instanceof AlertChannelError
          ? error.message
          : "告警渠道凭据或参数无效，请重新配置",
    };
  }

  let proxyAvailable = false;
  if (config.use_proxy && env.outbound) {
    try {
      proxyAvailable = Boolean(await env.outbound.isProxied());
    } catch {
      return {
        ok: false,
        retryable: false,
        http_status: null,
        via_proxy: false,
        proxy_fallback: true,
        message: "全局代理配置不可用，无法经代理发送告警",
      };
    }
  }
  const proxyFallback = Boolean(config.use_proxy && !proxyAvailable);
  const transport = proxyAvailable
    ? (u: string, init: RequestInit) => env.outbound!.fetch(u, init)
    : (u: string, init: RequestInit) => fetch(u, init);

  let response: Response;
  try {
    response = await transport(targetUrl, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const isTimeout =
      error instanceof DOMException &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      ok: false,
      retryable: true,
      http_status: null,
      via_proxy: proxyAvailable,
      proxy_fallback: proxyFallback,
      message:
        error instanceof HttpProxyRequestError
          ? error.message
          : isTimeout
            ? "请求目标服务超时"
            : "无法连接目标告警服务",
    };
  }

  const responseText = await readBoundedText(response, MAX_ALERT_RESPONSE_BYTES);
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    return {
      ok: false,
      retryable: false,
      http_status: response.status,
      via_proxy: proxyAvailable,
      proxy_fallback: proxyFallback,
      message: "目标返回重定向（已按安全策略拒绝跟随），请填写最终 HTTPS 地址",
    };
  }
  if (response.status === 429) {
    return {
      ok: false,
      retryable: true,
      http_status: 429,
      via_proxy: proxyAvailable,
      proxy_fallback: proxyFallback,
      message: "目标服务触发限流（HTTP 429）",
    };
  }
  if (response.status >= 500) {
    return {
      ok: false,
      retryable: true,
      http_status: response.status,
      via_proxy: proxyAvailable,
      proxy_fallback: proxyFallback,
      message: `目标服务暂时不可用（HTTP ${response.status}）`,
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      retryable: false,
      http_status: response.status,
      via_proxy: proxyAvailable,
      proxy_fallback: proxyFallback,
      message: `目标服务拒绝请求（HTTP ${response.status}），请检查凭据或参数`,
    };
  }
  if (channel === "telegram") {
    let ok = false;
    try {
      const parsed = JSON.parse(responseText) as { ok?: unknown };
      ok = parsed?.ok === true;
    } catch {
      ok = false;
    }
    if (!ok) {
      return {
        ok: false,
        retryable: false,
        http_status: response.status,
        via_proxy: proxyAvailable,
        proxy_fallback: proxyFallback,
        message: "Telegram API 未确认发送成功，请检查 Bot Token 与 Chat ID",
      };
    }
  }
  const kindLabel = payload.isTest ? "测试告警" : "凭据告警";
  return {
    ok: true,
    retryable: false,
    http_status: response.status,
    via_proxy: proxyAvailable,
    proxy_fallback: proxyFallback,
    message: proxyAvailable
      ? `${kindLabel}已通过代理发送成功`
      : proxyFallback
        ? `${kindLabel}已发送成功（全局代理未启用，已直连）`
        : `${kindLabel}已发送成功`,
  };
}

export async function testAlertChannel(
  db: Database,
  env: Env,
  input: unknown,
  now = Date.now(),
): Promise<AlertChannelTestResult> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new AlertChannelError("测试参数无效");
  const data = input as Record<string, unknown>;
  if (!isChannelKind(data.channel))
    throw new AlertChannelError("告警渠道类型无效");
  if ("enabled" in data || "remove" in data)
    throw new AlertChannelError("测试请求不能修改渠道启停或清除状态");

  const channel = data.channel;
  const row = await readRow(db);
  const hasDraft = Object.keys(data).some((k) => k !== "channel");
  const currentUseProxy = Boolean(row[`${channel}_use_proxy` as const]);

  let savedChannel:
    | WebhookChannelConfig
    | TelegramChannelConfig
    | EmailChannelConfig
    | undefined;
  let savedCorrupt = false;
  if (row.payload) {
    try {
      savedChannel = await decryptSingleChannel(row, channel, env);
    } catch {
      savedCorrupt = true;
    }
  }

  let target: WebhookChannelConfig | TelegramChannelConfig | EmailChannelConfig;
  if (!hasDraft) {
    if (savedCorrupt)
      throw new AlertChannelError(
        "告警配置无法解密，请恢复原 NOTIFIER_KEY 或重新保存该渠道配置",
        409,
      );
    if (!savedChannel) throw new AlertChannelError("请先填写或保存该渠道配置");
    target = { ...savedChannel, use_proxy: currentUseProxy };
  } else {
    try {
      if (channel === "webhook") {
        target = resolveWebhook(
          data,
          savedChannel as WebhookChannelConfig | undefined,
          currentUseProxy,
        ).config;
      } else if (channel === "telegram") {
        target = resolveTelegram(
          data,
          savedChannel as TelegramChannelConfig | undefined,
          currentUseProxy,
        ).config;
      } else {
        target = resolveEmail(
          data,
          savedChannel as EmailChannelConfig | undefined,
          currentUseProxy,
        ).config;
      }
    } catch (error) {
      if (savedCorrupt)
        throw new AlertChannelError(
          "当前渠道配置无法解密，请恢复原 NOTIFIER_KEY 或填写完整草稿参数测试",
          409,
        );
      throw error;
    }
  }

  const testCol = `${channel}_test_at` as const;
  const claimed = await db.run(
    `UPDATE alert_channels SET ${testCol}=? WHERE id=1 AND ${testCol}<=?`,
    now,
    now - TEST_COOLDOWN_MS,
  );
  if (!claimed.meta.changes) {
    const latest = await readRow(db);
    const retryAt = latest[testCol] + TEST_COOLDOWN_MS;
    throw new AlertChannelError("测试发送间隔为 10 秒，请稍后重试", 429, retryAt);
  }

  const sampleAccount = await db.one<{ account_id: number; username: string } | undefined>(
    "SELECT account_id,username FROM notifier WHERE account_id>0 ORDER BY id LIMIT 1",
  );
  const payload: AlertMessagePayload = {
    accountId: sampleAccount?.account_id ?? 0,
    username: sampleAccount?.username ?? "demo",
    reason: "测试告警发送链路",
    occurredAt: now,
    isTest: true,
  };

  const started = Date.now();
  const outcome =
    channel === "webhook"
      ? await sendAlertMessage("webhook", target as WebhookChannelConfig, payload, env)
      : channel === "telegram"
        ? await sendAlertMessage("telegram", target as TelegramChannelConfig, payload, env)
        : await sendAlertMessage("email", target as EmailChannelConfig, payload, env);
  return {
    channel,
    ok: outcome.ok,
    http_status: outcome.http_status,
    duration_ms: Math.max(0, Date.now() - started),
    via_proxy: outcome.via_proxy,
    message: outcome.message,
  };
}
