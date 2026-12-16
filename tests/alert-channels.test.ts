import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { readFile, readdir } from "node:fs/promises";
import { Database } from "../worker/db";
import {
  AlertChannelError,
  alertChannelsStatus,
  sendAlertMessage,
  testAlertChannel,
  updateAlertChannel,
} from "../worker/alert-channels";
import type { Env } from "../worker/types";

const admin = "synthetic-alert-admin-".repeat(3);
const key = "ab".repeat(32);
let mf: Miniflare;
let d1: Awaited<ReturnType<Miniflare["getD1Database"]>>;

const sql = (text: string) => text.replace(/--[^\n]*/g, "").replace(/\n/g, " ");

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: d1,
    APP_PAIR_RATE_LIMIT: { limit: async () => ({ success: true }) } as RateLimit,
    ADMIN_TOKEN: admin,
    NOTIFIER_KEY: key,
    ...overrides,
  };
}

async function api(path: string, method = "GET", body?: unknown) {
  return mf.dispatchFetch(`http://local/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${admin}`,
      "Content-Type": "application/json",
      Origin: "http://local",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  const result = await build({
    entryPoints: ["tests/harness.ts"],
    external: ["cloudflare:sockets"],
    bundle: true,
    write: false,
    format: "esm",
    target: "es2022",
  });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: result.outputFiles[0].text,
      compatibilityDate: "2026-10-19",
      d1Databases: ["DB"],
      bindings: { ADMIN_TOKEN: admin, NOTIFIER_KEY: key },
    }),
  );
  d1 = await mf.getD1Database("DB");
  for (const file of (await readdir("migrations")).sort()) {
    await d1.exec(sql(await readFile(`migrations/${file}`, "utf8")));
  }
});

afterAll(async () => {
  await mf.dispose();
});

beforeEach(async () => {
  await d1.exec(
    "UPDATE alert_channels SET webhook_enabled=0,telegram_enabled=0,email_enabled=0,webhook_use_proxy=0,telegram_use_proxy=0,email_use_proxy=0,webhook_summary='',telegram_summary='',email_summary='',webhook_test_at=0,telegram_test_at=0,email_test_at=0,payload='',updated_at=0 WHERE id=1; DELETE FROM alert_dispatches;",
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("external alert channels API & security boundaries", () => {
  it("encrypts secrets at rest, never returns raw secrets, and exposes alerts in GET /api/state", async () => {
    const res = await api("/alert-channels", "PUT", {
      channel: "webhook",
      enabled: true,
      url: "https://hooks.example.com/secret-path?token=topsecret",
      header_name: "X-Alert-Token",
      header_value: "super-secret-header",
      use_proxy: false,
    });
    expect(res.status).toBe(200);
    const saved = (await res.json()) as any;
    expect(saved.webhook).toMatchObject({
      configured: true,
      enabled: true,
      use_proxy: false,
      summary: "hooks.example.com",
      header_name: "X-Alert-Token",
      has_header_value: true,
    });
    expect(JSON.stringify(saved)).not.toMatch(/topsecret|super-secret-header|secret-path/);

    const row = await d1.prepare("SELECT payload FROM alert_channels WHERE id=1").first<{ payload: string }>();
    const envelope = JSON.parse(row!.payload) as Record<string, string>;
    expect(envelope.webhook).toMatch(/^1\./);
    expect(row?.payload).not.toContain("topsecret");
    expect(row?.payload).not.toContain("super-secret-header");

    const stateRes = await api("/state");
    expect(stateRes.status).toBe(200);
    const state = (await stateRes.json()) as any;
    expect(state.alerts.webhook.configured).toBe(true);
    expect(JSON.stringify(state)).not.toMatch(/topsecret|super-secret-header/);
  });

  it("enforces anti-exfiltration secret reuse rules on PUT and draft test, and supports clear_header_value", async () => {
    const db = new Database(d1);
    const env = makeEnv();

    // 1. Webhook: save url + header_value
    await updateAlertChannel(db, env, {
      channel: "webhook",
      enabled: true,
      url: "https://hooks.example.com/v1/abc",
      header_name: "Authorization",
      header_value: "Bearer secret-1",
      use_proxy: false,
    });

    // Leaving url blank reuses saved url & header_value; toggling use_proxy succeeds.
    const updatedProxy = await updateAlertChannel(db, env, {
      channel: "webhook",
      enabled: true,
      use_proxy: true,
    });
    expect(updatedProxy.webhook).toMatchObject({ configured: true, use_proxy: true, has_header_value: true });

    // Changing url with blank header_value MUST reject (anti-exfiltration!) on PUT AND draft test.
    await expect(
      updateAlertChannel(db, env, {
        channel: "webhook",
        enabled: true,
        url: "https://evil.example.net/steal",
      }),
    ).rejects.toThrow(AlertChannelError);
    await expect(
      testAlertChannel(db, env, {
        channel: "webhook",
        url: "https://evil.example.net/steal",
      }),
    ).rejects.toThrow(AlertChannelError);

    // Explicit clear_header_value removes optional auth header without re-pasting private url.
    const clearedHeader = await updateAlertChannel(db, env, {
      channel: "webhook",
      enabled: true,
      clear_header_value: true,
    });
    expect(clearedHeader.webhook).toMatchObject({
      configured: true,
      summary: "hooks.example.com",
      has_header_value: false,
    });

    // 2. Telegram: changing api_base without re-entering bot_token MUST reject on PUT & test.
    await updateAlertChannel(db, env, {
      channel: "telegram",
      enabled: true,
      bot_token: "12345678:ABCDEFGHIJKLMNOPQRSTUVWXYZ_1234",
      chat_id: "-1001234567890",
      api_base: "https://api.telegram.org",
    });
    // Editing chat_id alone reuses saved bot_token.
    const changedChat = await updateAlertChannel(db, env, {
      channel: "telegram",
      enabled: true,
      chat_id: "@my_alerts_channel",
    });
    expect(changedChat.telegram).toMatchObject({ chat_id: "@my_alerts_channel", has_bot_token: true });

    await expect(
      updateAlertChannel(db, env, {
        channel: "telegram",
        enabled: true,
        api_base: "https://tg-proxy.example.net",
      }),
    ).rejects.toThrow(AlertChannelError);
    await expect(
      testAlertChannel(db, env, {
        channel: "telegram",
        api_base: "https://tg-proxy.example.net",
      }),
    ).rejects.toThrow(AlertChannelError);

    // 3. Email: changing provider or Mailgun region without re-entering api_key MUST reject.
    await updateAlertChannel(db, env, {
      channel: "email",
      enabled: true,
      provider: "mailgun",
      region: "us",
      domain: "mg.example.com",
      api_key: "key-secret-mailgun",
      from: "V2Echo <alerts@mg.example.com>",
      to: "user@example.com",
    });
    // Editing `to` on same provider+region reuses api_key.
    const changedTo = await updateAlertChannel(db, env, {
      channel: "email",
      enabled: true,
      to: "other@example.com",
    });
    expect(changedTo.email).toMatchObject({ to: "other@example.com", has_api_key: true });

    await expect(
      updateAlertChannel(db, env, {
        channel: "email",
        enabled: true,
        provider: "mailgun",
        region: "eu",
      }),
    ).rejects.toThrow(AlertChannelError);
    await expect(
      testAlertChannel(db, env, {
        channel: "email",
        provider: "resend",
      }),
    ).rejects.toThrow(AlertChannelError);
  });

  it.each([
    "http://hooks.example.com/a",
    "https://user:pass@hooks.example.com/a",
    "https://localhost/hook",
    "https://sub.localhost/hook",
    "https://service.local/hook",
    "https://metadata.internal/hook",
    "https://127.0.0.1/hook",
    "https://10.0.0.1/hook",
    "https://172.16.0.1/hook",
    "https://192.168.1.1/hook",
    "https://169.254.169.254/latest/meta-data",
    "https://100.64.0.1/hook",
    "https://[::1]/hook",
    "https://[::ffff:127.0.0.1]/hook",
    "https://[fd00::1]/hook",
    "https://[fe80::1]/hook",
    "https://intranet/hook",
  ])("blocks SSRF or non-HTTPS URL: %s", async (badUrl) => {
    const db = new Database(d1);
    const env = makeEnv();
    await expect(
      updateAlertChannel(db, env, {
        channel: "webhook",
        enabled: true,
        url: badUrl,
      }),
    ).rejects.toThrow(AlertChannelError);
  });

  it("formats requests for Webhook, Telegram, Resend, Mailgun, and Brevo, rejects 3xx redirects, routes use_proxy, and enforces 10s test cooldown", async () => {
    const db = new Database(d1);
    const calls: { via: "direct" | "proxy"; url: string; init: RequestInit }[] = [];
    const directFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ via: "direct", url: String(input), init: init ?? {} });
      if (String(input).includes("/sendMessage")) return Response.json({ ok: true, result: { message_id: 1 } });
      return new Response("ok", { status: 200 });
    });
    const proxyFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ via: "proxy", url: String(input), init: init ?? {} });
      return new Response("ok", { status: 202 });
    });
    const env = makeEnv({
      outbound: {
        isProxied: async () => true,
        fetch: proxyFetch as any,
        close: async () => {},
      },
    });
    vi.stubGlobal("fetch", directFetch);

    // Webhook direct (use_proxy=false)
    await updateAlertChannel(db, env, {
      channel: "webhook",
      enabled: true,
      url: "https://hooks.example.com/alert",
      header_name: "X-Key",
      header_value: "wk-secret",
      use_proxy: false,
    });
    const t0 = 1_800_000_000_000;
    const whTest = await testAlertChannel(db, env, { channel: "webhook" }, t0);
    expect(whTest).toMatchObject({ ok: true, channel: "webhook", http_status: 200, via_proxy: false });
    expect(calls[0].via).toBe("direct");
    expect(calls[0].init.redirect).toBe("manual");
    const whBody = JSON.parse(String(calls[0].init.body));
    expect(whBody).toMatchObject({ event: "credentials_expired", severity: "warning", test: true });

    // Cooldown rejects immediate repeat test (<10s)
    await expect(testAlertChannel(db, env, { channel: "webhook" }, t0 + 5_000)).rejects.toThrow(AlertChannelError);

    // After 10s, draft with use_proxy=true routes via proxy!
    const whProxyTest = await testAlertChannel(db, env, { channel: "webhook", use_proxy: true }, t0 + 10_000);
    expect(whProxyTest).toMatchObject({ ok: true, http_status: 202, via_proxy: true });
    expect(calls[1].via).toBe("proxy");

    // Telegram
    await updateAlertChannel(db, env, {
      channel: "telegram",
      enabled: true,
      bot_token: "12345678:ABCDEFGHIJKLMNOPQRSTUVWXYZ_1234",
      chat_id: "987654321",
    });
    const tgTest = await testAlertChannel(db, env, { channel: "telegram" }, t0);
    expect(tgTest).toMatchObject({ ok: true, channel: "telegram", http_status: 200 });
    expect(calls[2].url).toBe("https://api.telegram.org/bot12345678:ABCDEFGHIJKLMNOPQRSTUVWXYZ_1234/sendMessage");
    expect(JSON.parse(String(calls[2].init.body))).toMatchObject({
      chat_id: "987654321",
      disable_web_page_preview: true,
    });

    // Email: Resend, Mailgun EU, Brevo
    const msg = {
      accountId: 42,
      username: "wizcheu",
      reason: "Cookie 身份已失效",
      occurredAt: t0,
      isTest: false,
    };
    const resend = await sendAlertMessage(
      "email",
      {
        provider: "resend",
        api_key: "re_123",
        from: "V2Echo <alert@example.com>",
        to: "me@example.com",
        domain: "",
        region: "us",
        use_proxy: false,
      },
      msg,
      env,
    );
    expect(resend.ok).toBe(true);
    expect(calls[3].url).toBe("https://api.resend.com/emails");
    expect(new Headers(calls[3].init.headers).get("authorization")).toBe("Bearer re_123");

    const mailgun = await sendAlertMessage(
      "email",
      {
        provider: "mailgun",
        api_key: "mg_123",
        from: "alert@mg.example.com",
        to: "me@example.com",
        domain: "mg.example.com",
        region: "eu",
        use_proxy: false,
      },
      msg,
      env,
    );
    expect(mailgun.ok).toBe(true);
    expect(calls[4].url).toBe("https://api.eu.mailgun.net/v3/mg.example.com/messages");
    expect(new Headers(calls[4].init.headers).get("content-type")).toBe("application/x-www-form-urlencoded");

    const brevo = await sendAlertMessage(
      "email",
      {
        provider: "brevo",
        api_key: "xkeysib-123",
        from: "V2Echo <alert@example.com>",
        to: "me@example.com",
        domain: "",
        region: "us",
        use_proxy: false,
      },
      msg,
      env,
    );
    expect(brevo.ok).toBe(true);
    expect(calls[5].url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(new Headers(calls[5].init.headers).get("api-key")).toBe("xkeysib-123");
    expect(JSON.parse(String(calls[5].init.body)).sender).toEqual({
      name: "V2Echo",
      email: "alert@example.com",
    });

    // 3xx redirect rejected as non-retryable failure without echoing Location
    directFetch.mockResolvedValueOnce(
      new Response("secret-body", { status: 302, headers: { location: "https://internal.secret/x" } }),
    );
    const redirected = await sendAlertMessage(
      "webhook",
      { url: "https://hooks.example.com/alert", header_name: "Authorization", header_value: "", use_proxy: false },
      msg,
      env,
    );
    expect(redirected).toMatchObject({ ok: false, retryable: false, http_status: 302 });
    expect(redirected.message).not.toMatch(/secret-body|internal\.secret/);

    // Clear channel resets state cleanly
    const removed = await updateAlertChannel(db, env, { channel: "webhook", remove: true });
    expect(removed.webhook).toMatchObject({ configured: false, enabled: false, summary: "" });
    const status = await alertChannelsStatus(db, env);
    expect(status.webhook.configured).toBe(false);
    expect(status.telegram.configured).toBe(true);
  });

  it("preserves other channels' ciphertexts on remove without NOTIFIER_KEY and allows per-channel recovery after key rotation", async () => {
    const db = new Database(d1);
    const env = makeEnv();
    await updateAlertChannel(db, env, {
      channel: "webhook",
      enabled: true,
      url: "https://hooks.example.com/keep-check",
      header_value: "Bearer secret-webhook",
    });
    await updateAlertChannel(db, env, {
      channel: "telegram",
      enabled: true,
      bot_token: "123456789:AABBCCDDEEFFGGHHIIJJKKLLMMNNOOPP",
      chat_id: "987654321",
    });

    // Critical 1: removing webhook while NOTIFIER_KEY is missing must NOT destroy telegram ciphertext
    const noKeyEnv = makeEnv({ NOTIFIER_KEY: "" });
    await updateAlertChannel(db, noKeyEnv, { channel: "webhook", remove: true });
    const restored = await alertChannelsStatus(db, env);
    expect(restored.webhook.configured).toBe(false);
    expect(restored.telegram).toMatchObject({
      configured: true,
      enabled: true,
      has_bot_token: true,
      chat_id: "987654321",
    });

    // Re-add webhook, then rotate NOTIFIER_KEY: replacing or removing one channel must not deadlock with 409
    await updateAlertChannel(db, env, {
      channel: "webhook",
      enabled: true,
      url: "https://hooks.example.com/old",
    });
    const rotatedEnv = makeEnv({ NOTIFIER_KEY: "cd".repeat(32) });
    const replaced = await updateAlertChannel(db, rotatedEnv, {
      channel: "webhook",
      enabled: true,
      url: "https://hooks.example.com/new",
    });
    expect(replaced.webhook).toMatchObject({ configured: true, enabled: true, summary: "hooks.example.com" });
    const removedOther = await updateAlertChannel(db, rotatedEnv, {
      channel: "telegram",
      remove: true,
    });
    expect(removedOther.telegram.configured).toBe(false);
    expect(removedOther.webhook.configured).toBe(true);
  });

  it("rejects non-ASCII secrets with HTTP 400 and isolates sendAlertMessage errors without throwing", async () => {
    const db = new Database(d1);
    const env = makeEnv();
    await expect(
      updateAlertChannel(db, env, {
        channel: "email",
        enabled: true,
        provider: "mailgun",
        api_key: "key-中文密钥",
        from: "alert@example.com",
        to: "me@example.com",
        domain: "mg.example.com",
        region: "us",
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      updateAlertChannel(db, env, {
        channel: "webhook",
        enabled: true,
        url: "https://hooks.example.com/non-ascii",
        header_value: "Bearer 令牌—123",
      }),
    ).rejects.toMatchObject({ status: 400 });

    // Even if a legacy/corrupt non-ASCII Mailgun key or broken outbound proxy is encountered at send time,
    // sendAlertMessage returns a structured non-retryable failure instead of throwing.
    const msg = {
      accountId: 7,
      username: "tester",
      reason: "Cookie 已失效",
      occurredAt: Date.UTC(2026, 11, 16, 4, 0, 0),
      isTest: false,
    };
    const badMailgun = await sendAlertMessage(
      "email",
      {
        provider: "mailgun",
        api_key: "key-中文",
        from: "alert@example.com",
        to: "me@example.com",
        domain: "mg.example.com",
        region: "us",
        use_proxy: false,
      },
      msg,
      env,
    );
    expect(badMailgun).toMatchObject({ ok: false, retryable: false, http_status: null });

    const brokenProxyEnv = makeEnv({
      outbound: {
        isProxied: async () => {
          throw new Error("corrupt proxy ciphertext");
        },
        fetch: async () => new Response("nope", { status: 500 }),
      },
    });
    const proxyFailure = await sendAlertMessage(
      "webhook",
      {
        url: "https://hooks.example.com/ok",
        header_name: "Authorization",
        header_value: "",
        use_proxy: true,
      },
      msg,
      brokenProxyEnv,
    );
    expect(proxyFailure).toMatchObject({ ok: false, retryable: false, http_status: null });
  });

  it.each([
    "https://0177.0.0.1../hook",
    "https://0x7f.0.0.1../hook",
    "https://2130706433/hook",
    "https://127.1/hook",
    "https://[2001:0::1]/hook",
    "https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/hook",
    "https://[2001:2::1]/hook",
    "https://[2001:10::1]/hook",
    "https://[2001:20::1]/hook",
  ])("rejects SSRF edge-case host %s", async (badUrl) => {
    const db = new Database(d1);
    const env = makeEnv();
    await expect(
      updateAlertChannel(db, env, { channel: "webhook", enabled: true, url: badUrl }),
    ).rejects.toBeInstanceOf(AlertChannelError);
  });

  it("enforces admin auth, same-origin, and allowed HTTP methods on alert-channel routes", async () => {
    const unauth = await mf.dispatchFetch("http://local/api/alert-channels");
    expect(unauth.status).toBe(401);

    const badOrigin = await mf.dispatchFetch("http://local/api/alert-channels", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${admin}`,
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ channel: "webhook", enabled: false }),
    });
    expect(badOrigin.status).toBe(403);

    const badMethod = await api("/alert-channels", "DELETE");
    expect(badMethod.status).toBe(405);

    const badTestMethod = await api("/alert-channels/test", "GET");
    expect(badTestMethod.status).toBe(405);
  });
});
