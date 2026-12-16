import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { readFile, readdir } from "node:fs/promises";
import { seal } from "../worker/notifier/crypto";
import type { Env } from "../worker/types";

const admin = "synthetic-cred-alert-".repeat(3);
const key = "ab".repeat(32);
const binding = "11111111-1111-4111-8111-111111111111";
const senderToken = "S".repeat(43);
const cookie = "A2=synthetic-cookie";
const pat = "synthetic-pat";
const homeHtml = (unread = 0, username = "tester") =>
  `<a class="top" href="/member/${username}">${username}</a><div id="Rightbar"><a href="/notifications">${unread} unread notifications</a></div><div id="Main"><span class="item_title"><a href="/t/123">topic</a></span></div>`;
const profileBody = { success: true, result: { id: 7, username: "tester" } };

let mf: Miniflare;
let d1: Awaited<ReturnType<Miniflare["getD1Database"]>>;
const externalCalls: { url: string; headers: Record<string, string>; body: any }[] = [];
let externalResponses: Array<{ status?: number; body?: unknown; error?: boolean }> = [];

const sql = (text: string) => text.replace(/--[^\n]*/g, "").replace(/\n/g, " ");

async function call(path: string, data: unknown = {}) {
  return mf
    .dispatchFetch(`http://local${path}`, {
      method: "POST",
      body: JSON.stringify(data),
    })
    .then((r) => r.json()) as Promise<any>;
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

async function seedPairedAccount(now: number, enabled = 1) {
  const env = { DB: d1, NOTIFIER_KEY: key } as Env;
  const credPayload = await seal(env, "v2ex-credentials:1", { cookie, pat });
  const senderEnc = await seal(env, `sender:${binding}`, senderToken);
  const scopeBuf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify([cookie, pat])),
  );
  const scope = [...new Uint8Array(scopeBuf)]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
  await d1.batch([
    d1.prepare("INSERT OR IGNORE INTO notifier(id) VALUES(1)"),
    d1.prepare("INSERT OR IGNORE INTO watch_control(id) VALUES(1)"),
    d1
      .prepare(
        `UPDATE notifier SET enabled=?,account_id=7,username='tester',credential_scope=?,verified_at=?,verify_until=0,binding_id=?,sender_enc=?,paired_at=?,blocked='',scan_stage='idle',scan_error='',scan_failures=0,scan_until=0,next_scan=0,relay_until=0,relay_failures=0,relay_error='',next_dispatch=0,credential_alert_seq=0,credential_alert_active=0,check_start_hour=8,check_end_hour=24 WHERE id=1`,
      )
      .bind(enabled, scope, now - 1000, binding, senderEnc, now - 10000),
    d1
      .prepare(
        "INSERT OR REPLACE INTO notifier_credentials(id,payload,updated_at,encryption_version) VALUES(1,?,?,2)",
      )
      .bind(credPayload, now - 1000),
    d1.prepare(
      "UPDATE control SET lease='',lease_until=0,next_dispatch=0,api_until=0,web_until=0,api_forbidden_failures=0,web_forbidden_failures=0 WHERE id=1",
    ),
  ]);
}

beforeAll(async () => {
  const result = await build({
    entryPoints: ["tests/notifier.harness.ts"],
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
      outboundService: async (request: Request) => {
        const raw = await request.text();
        let parsed: any = raw;
        try {
          parsed = raw ? JSON.parse(raw) : null;
        } catch {
          /* form or plain text */
        }
        externalCalls.push({
          url: request.url,
          headers: Object.fromEntries(request.headers),
          body: parsed,
        });
        const next = externalResponses.shift();
        if (next?.error) throw new Error("synthetic external network failure");
        const body =
          next?.body === undefined
            ? "ok"
            : typeof next.body === "string"
              ? next.body
              : JSON.stringify(next.body);
        return new Response(body, { status: next?.status ?? 200 });
      },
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
  externalCalls.length = 0;
  externalResponses = [];
  await d1.exec(
    `DELETE FROM notification_outbox; DELETE FROM notification_candidates; DELETE FROM notification_dedup; DELETE FROM notification_checks; DELETE FROM alert_dispatches; DELETE FROM watch_targets; UPDATE watch_control SET config='',next_sync=9999999999999,ownership_committed=0 WHERE id=1; UPDATE alert_channels SET webhook_enabled=0,telegram_enabled=0,email_enabled=0,webhook_use_proxy=0,telegram_use_proxy=0,email_use_proxy=0,webhook_summary='',telegram_summary='',email_summary='',webhook_test_at=0,telegram_test_at=0,email_test_at=0,payload='',updated_at=0 WHERE id=1;`,
  );
});

const fullHealth = {
  body: {
    notification_details: 1,
    notification_body_encryption: 2,
    notification_routing: 1,
    notification_test_samples: 1,
    notification_test_avatars: 1,
    assistant_alerts: 1,
    max_events: 20,
    max_receipts: 50,
    max_sync_bytes: 65536,
    sync_interval: 30,
  },
};

describe("credential expiration alerts state machine & delivery", () => {
  it("enqueues 1 APNs assistant_alert and enabled external dispatches on first Cookie failure, delivers both immediately, deduplicates repeat failures, and re-arms after recovery", async () => {
    // 2026-12-16 12:00:00 Beijing time (inside check window 08:00-24:00)
    const now = Date.UTC(2026, 11, 16, 4, 0, 0);
    await seedPairedAccount(now, 1);

    const saveRes = await api("/alert-channels", "PUT", {
      channel: "webhook",
      enabled: true,
      url: "https://hooks.example.com/cred",
      header_value: "Bearer alert-secret",
    });
    expect(saveRes.status).toBe(200);

    const round1 = await call("/round", {
      now,
      accountID: 1,
      responses: [
        { status: 302, headers: { location: "/signin" }, body: "" },
        fullHealth,
        { receiptStatus: "apns_accepted" },
      ],
    });
    expect(round1.error).toBeUndefined();

    const stateAfter = await d1
      .prepare("SELECT blocked,credential_alert_seq FROM notifier WHERE id=1")
      .first<{ blocked: string; credential_alert_seq: number }>();
    expect(stateAfter).toEqual({ blocked: "credentials", credential_alert_seq: 1 });

    // APNs assistant_alert sent without /v1/recipient-keys lookup, strict minimal enum wire
    const urls = round1.calls.map((c: any) => c.url);
    expect(urls.some((u: string) => u.includes("/v1/recipient-keys"))).toBe(false);
    const syncCall = round1.calls.find((c: any) => c.url.endsWith("/v1/sync"));
    expect(syncCall.body.events.length).toBe(1);
    expect(syncCall.body.events[0]).toMatchObject({
      type: "assistant_alert",
      source_account_id: 7,
      alert_kind: "credentials",
    });
    expect(Object.keys(syncCall.body.events[0]).sort()).toEqual([
      "alert_kind",
      "created_at",
      "event_id",
      "expires_at",
      "source_account_id",
      "type",
    ]);

    // External webhook delivered once with @tester and safe reason
    expect(externalCalls.length).toBe(1);
    expect(externalCalls[0].url).toBe("https://hooks.example.com/cred");
    expect(externalCalls[0].body).toMatchObject({
      event: "credentials_expired",
      account: { username: "tester", id: 7 },
      reason: "Cookie 身份已失效",
      test: false,
    });

    // Delivery records filter supports type=assistant_alert & local preview works
    const recRes = await api("/accounts/1/notifier/records?view=deliveries&type=assistant_alert");
    expect(recRes.status).toBe(200);
    const records = (await recRes.json()) as any;
    expect(records.items.length).toBe(1);
    const previewRes = await api(`/accounts/1/notifier/events/${records.items[0].event_id}`);
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as any;
    expect(preview.title).toContain("@tester");
    expect(preview.body).toContain("Cookie");

    // Repeated failed verify while already blocked MUST NOT enqueue a second alert
    const failedVerify = await call("/action", {
      action: "verify",
      now: now + 120_000,
      accountID: 1,
      responses: [{ body: profileBody }, { status: 302, body: "" }],
    });
    expect(failedVerify.error).toContain("Cookie");
    expect(
      (await d1.prepare("SELECT COUNT(*) AS n FROM notification_outbox WHERE type='assistant_alert'").first<{ n: number }>())?.n,
    ).toBe(1);
    expect(
      (await d1.prepare("SELECT COUNT(*) AS n FROM alert_dispatches").first<{ n: number }>())?.n,
    ).toBe(1);

    // Recover via verify (uses real HTMLRewriter in Miniflare!) -> blocked clears -> next Cookie failure fires incident #2
    const okVerify = await call("/action", {
      action: "verify",
      now: now + 240_000,
      accountID: 1,
      responses: [{ body: profileBody }, { body: homeHtml(0) }],
    });
    expect(okVerify.error).toBeUndefined();

    const round2 = await call("/round", {
      now: now + 480_000,
      accountID: 1,
      responses: [
        { status: 302, headers: { location: "/signin" }, body: "" },
        fullHealth,
        { receiptStatus: "apns_accepted" },
      ],
    });
    expect(round2.error).toBeUndefined();
    const syncCall2 = round2.calls.find((c: any) => c.url.endsWith("/v1/sync"));
    expect(syncCall2.body.events[0].event_id).not.toBe(syncCall.body.events[0].event_id);
    expect(externalCalls.length).toBe(2);
  });

  it("defers assistant_alert when central relay lacks assistant_alerts capability, blocks normal notifications while blocked, retries webhook during quiet hours, and cancels pending APNs alert on recovery", async () => {
    // 2026-12-16 03:00:00 Beijing time (OUTSIDE check window 08:00-24:00)
    const quietNow = Date.UTC(2026, 11, 15, 19, 0, 0);
    await seedPairedAccount(quietNow, 1);

    await api("/alert-channels", "PUT", {
      channel: "webhook",
      enabled: true,
      url: "https://hooks.example.com/retry",
    });

    // Pre-existing normal pending notification must NOT be sent while blocked='credentials'
    await d1
      .prepare(
        `INSERT INTO notification_outbox(event_id,account_id,notification_id,binding_id,type,kind,unread,avatar_url,content_enc,wire,status,attempts,next_at,created_at,expires_at,updated_at,detail)
         VALUES(?,7,100,?,'notification','reply',1,'','',?,'pending',0,0,?,?,?,'waiting')`,
      )
      .bind(
        "a".repeat(64),
        binding,
        JSON.stringify({ event_id: "a".repeat(64), type: "notification", notification_id: 100, notification_kind: "reply" }),
        quietNow - 5000,
        quietNow + 86400000,
        quietNow - 5000,
      )
      .run();

    // Trigger credentials block via manual verify during quiet hours
    const failedVerify = await call("/action", {
      action: "verify",
      now: quietNow,
      accountID: 1,
      responses: [{ body: profileBody }, { status: 401, body: "" }],
    });
    expect(failedVerify.error).toContain("Cookie");

    // External webhook returns 503 first (retryable), then 200 on retry
    externalResponses = [{ status: 503, body: "down" }, { status: 200, body: "ok" }];
    const oldHealth = {
      body: {
        notification_details: 1,
        notification_body_encryption: 2,
        notification_routing: 1,
        notification_test_samples: 1,
        notification_test_avatars: 1,
        max_events: 20,
        max_receipts: 50,
        max_sync_bytes: 65536,
        sync_interval: 30,
      },
    };

    const tick1 = await call("/round", {
      now: quietNow + 10_000,
      responses: [oldHealth],
    });
    expect(tick1.calls.some((c: any) => c.url.endsWith("/v1/sync"))).toBe(false);
    expect(
      await d1.prepare("SELECT status,detail FROM notification_outbox WHERE type='assistant_alert'").first(),
    ).toEqual({ status: "pending", detail: "等待推送服务支持凭据告警" });
    expect(
      await d1.prepare("SELECT status,attempts,http_status FROM alert_dispatches").first(),
    ).toEqual({ status: "pending", attempts: 1, http_status: 503 });

    // Next cron tick 70s later (still quiet hours!): webhook retry succeeds
    await call("/round", {
      now: quietNow + 75_000,
      responses: [oldHealth],
    });
    expect(
      await d1.prepare("SELECT status,attempts,http_status FROM alert_dispatches").first(),
    ).toEqual({ status: "sent", attempts: 2, http_status: 200 });

    // User fixes credentials before APNs alert could send -> pending APNs alert is cancelled
    const okVerify = await call("/action", {
      action: "verify",
      now: quietNow + 180_000,
      accountID: 1,
      responses: [{ body: profileBody }, { body: homeHtml(0) }],
    });
    expect(okVerify.error).toBeUndefined();
    expect(
      (await d1.prepare("SELECT status FROM notification_outbox WHERE type='assistant_alert'").first<{ status: string }>())?.status,
    ).toBe("cancelled");
  });

  it("triggers credential alert from watchStep and isolates external network failures from notifier state", async () => {
    const now = Date.UTC(2026, 11, 16, 4, 0, 0);
    await seedPairedAccount(now, 1);

    await api("/alert-channels", "PUT", {
      channel: "webhook",
      enabled: true,
      url: "https://hooks.example.com/watch-fail",
    });

    const watchConfig = {
      profile_id: binding,
      source_account_id: 7,
      assistant_id: "33333333-3333-4333-8333-333333333333",
      revision: 1,
      source_generation: 1,
      max_topics: 20,
      following: { enabled: true, epoch: 1, enabled_at: Math.floor(now / 1000) },
      topics: [],
      applied_revision: 1,
      recipient_count: 1,
      capable_recipient_count: 1,
      last_seen: Math.floor(now / 1000),
      last_checked: 0,
      runtime_status: "ready",
      config_owner: "assistant",
    };
    await d1.batch([
      d1
        .prepare("UPDATE watch_control SET config=?,ownership_committed=1,config_owner='assistant',next_sync=? WHERE id=1")
        .bind(JSON.stringify(watchConfig), now + 3_600_000),
      d1
        .prepare("INSERT INTO watch_targets(notifier_id,target_key,topic_id,epoch,enabled_at,next_check) VALUES(1,'following',0,1,?,0)")
        .bind(now),
    ]);

    // watchStep gets HTML signed in as a different user -> watch-parsers throws block='credentials'
    const watchRes = await call("/watch", {
      now,
      accountID: 1,
      responses: [{ body: '<a class="top" href="/member/otheruser">otheruser</a><div id="Main"></div>' }],
    });
    expect(watchRes.error).toBeUndefined();
    expect(
      await d1.prepare("SELECT blocked,credential_alert_seq FROM notifier WHERE id=1").first(),
    ).toEqual({ blocked: "credentials", credential_alert_seq: 1 });
    expect(
      (await d1.prepare("SELECT COUNT(*) AS n FROM notification_outbox WHERE type='assistant_alert'").first<{ n: number }>())?.n,
    ).toBe(1);
    expect(
      (await d1.prepare("SELECT COUNT(*) AS n FROM alert_dispatches").first<{ n: number }>())?.n,
    ).toBe(1);

    // Miniflare converts a thrown outboundService error into HTTP 500; verify retryable isolation
    externalResponses = [{ error: true }];
    const round = await call("/round", {
      now: now + 60_000,
      accountID: 1,
      responses: [fullHealth, { receiptStatus: "apns_accepted" }],
    });
    expect(round.error).toBeUndefined();
    expect(
      (await d1.prepare("SELECT relay_error FROM notifier WHERE id=1").first<{ relay_error: string }>())?.relay_error,
    ).toBe("");
    expect(
      await d1.prepare("SELECT status,attempts,http_status FROM alert_dispatches").first(),
    ).toEqual({ status: "pending", attempts: 1, http_status: 500 });
  });

  it("cleans up alert_dispatches when deleting an account", async () => {
    const now = Date.UTC(2026, 11, 16, 4, 0, 0);
    await seedPairedAccount(now, 1);
    await d1
      .prepare(
        `INSERT INTO alert_dispatches(id,notifier_id,account_id,username,channel,alert_kind,reason,status,attempts,next_at,created_at,expires_at,updated_at)
         VALUES('d1',1,7,'tester','webhook','credentials','Cookie 身份已失效','sent',1,0,?,?,?)`,
      )
      .bind(now, now + 86400000, now)
      .run();

    externalResponses = [{ status: 200, body: { revoked: true } }];
    const delRes = await api("/accounts/1", "DELETE");
    expect(delRes.status).toBe(200);
    const remaining = await d1
      .prepare("SELECT COUNT(*) AS n FROM alert_dispatches")
      .first<{ n: number }>();
    expect(remaining?.n).toBe(0);
  });

  it("cancels retried pending APNs alerts on recovery, prevents pairing/credentials oscillation spam, and isolates single-channel dispatch corruption", async () => {
    const now = Date.UTC(2026, 11, 16, 4, 0, 0);
    await seedPairedAccount(now, 1);

    await api("/alert-channels", "PUT", {
      channel: "webhook",
      enabled: true,
      url: "https://hooks.example.com/healthy",
    });
    await api("/alert-channels", "PUT", {
      channel: "telegram",
      enabled: true,
      bot_token: "123456789:AABBCCDDEEFFGGHHIIJJKKLLMMNNOOPP",
      chat_id: "987654321",
    });

    // Enter credentials block; simulate 1 failed APNs sync attempt (attempts = 1, still pending)
    await call("/action", {
      action: "verify",
      now,
      accountID: 1,
      responses: [{ body: profileBody }, { status: 302, headers: { location: "/signin" }, body: "" }],
    });
    await d1
      .prepare("UPDATE notification_outbox SET attempts=1,next_at=? WHERE type='assistant_alert'")
      .bind(now + 60_000)
      .run();

    // Corrupt only webhook ciphertext inside payload while keeping telegram intact;
    // dispatchPendingAlerts must mark webhook failed and STILL deliver telegram in the same tick.
    const raw = await d1.prepare("SELECT payload FROM alert_channels WHERE id=1").first<{ payload: string }>();
    const parsedPayload = JSON.parse(raw!.payload) as Record<string, string>;
    parsedPayload.webhook = "1.corrupt.ciphertext";
    await d1
      .prepare("UPDATE alert_channels SET payload=? WHERE id=1")
      .bind(JSON.stringify(parsedPayload))
      .run();

    externalResponses = [{ status: 200, body: { ok: true, result: { message_id: 7 } } }];
    await call("/round", {
      now: now + 5_000,
      accountID: 1,
      responses: [],
    });
    const dispatches = (
      await d1
        .prepare("SELECT channel,status FROM alert_dispatches ORDER BY channel")
        .all<{ channel: string; status: string }>()
    ).results;
    expect(dispatches).toEqual([
      { channel: "telegram", status: "sent" },
      { channel: "webhook", status: "failed" },
    ]);

    // Important 3: If pairing breaks (blocked='pairing') while credentials are STILL unrecovered,
    // a subsequent verify failure must NOT enqueue another APNs alert onto the revoked pairing
    // and must NOT spam another external alert.
    await d1.prepare("UPDATE notifier SET blocked='pairing' WHERE id=1").run();
    await call("/action", {
      action: "verify",
      now: now + 70_000,
      accountID: 1,
      responses: [{ body: profileBody }, { status: 302, headers: { location: "/signin" }, body: "" }],
    });
    expect(
      (await d1.prepare("SELECT COUNT(*) AS n FROM notification_outbox WHERE type='assistant_alert'").first<{ n: number }>())?.n,
    ).toBe(1);
    expect(
      (await d1.prepare("SELECT COUNT(*) AS n FROM alert_dispatches").first<{ n: number }>())?.n,
    ).toBe(2);

    // Important 2: Credential recovery must cancel pending APNs alert EVEN when attempts > 0
    const recovered = await call("/action", {
      action: "verify",
      now: now + 140_000,
      accountID: 1,
      responses: [{ body: profileBody }, { body: homeHtml(0) }],
    });
    expect(recovered.error).toBeUndefined();
    expect(
      (await d1.prepare("SELECT status FROM notification_outbox WHERE type='assistant_alert'").first<{ status: string }>())?.status,
    ).toBe("cancelled");

    // When an account is ALREADY blocked='pairing' before credentials fail,
    // a credential failure fires external alerts once without queueing an APNs alert onto the revoked pairing.
    await d1.exec("DELETE FROM notification_outbox; DELETE FROM alert_dispatches;");
    await d1.prepare("UPDATE notifier SET blocked='pairing',credential_alert_active=0 WHERE id=1").run();
    await call("/action", {
      action: "verify",
      now: now + 220_000,
      accountID: 1,
      responses: [{ body: profileBody }, { status: 302, headers: { location: "/signin" }, body: "" }],
    });
    expect(
      (await d1.prepare("SELECT blocked,credential_alert_active FROM notifier WHERE id=1").first()),
    ).toEqual({ blocked: "pairing", credential_alert_active: 1 });
    expect(
      (await d1.prepare("SELECT COUNT(*) AS n FROM notification_outbox WHERE type='assistant_alert'").first<{ n: number }>())?.n,
    ).toBe(0);
    expect(
      (await d1.prepare("SELECT COUNT(*) AS n FROM alert_dispatches").first<{ n: number }>())?.n,
    ).toBe(2);
  });
});
