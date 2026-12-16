import type { AlertChannelKind } from "../../shared/alert-contracts";
import {
  ALERT_CHANNELS,
  loadAlertChannelConfig,
  readAlertChannelsRow,
  sendAlertMessage,
  type EmailChannelConfig,
  type TelegramChannelConfig,
  type WebhookChannelConfig,
} from "../alert-channels";
import { digest } from "../parsers";
import type { Context } from "./context";
import { seal, storageReady } from "./crypto";
import { scopeContent, type Notifier } from "./model";

const RETRY_DELAYS_MS = [60_000, 300_000, 900_000];
const MAX_ATTEMPTS = 4;
const ALERT_TTL_MS = 86_400_000;

interface PendingAlertRow {
  id: string;
  notifier_id: number;
  account_id: number;
  username: string;
  channel: AlertChannelKind;
  alert_kind: "credentials";
  reason: string;
  attempts: number;
  created_at: number;
  expires_at: number;
}

interface AlertChannelFlagsRow {
  webhook_enabled: number;
  telegram_enabled: number;
  email_enabled: number;
  webhook_summary: string;
  telegram_summary: string;
  email_summary: string;
  payload: string;
}

/**
 * Build atomic D1 statements for entering `blocked = 'credentials'`.
 * Emits at most 1 APNs `assistant_alert` and 1 dispatch per enabled external channel
 * strictly on a transition from `blocked !== 'credentials'` for an initialized account.
 */
export async function credentialsBlockedAlertWrites(
  c: Context,
  state: Notifier,
  reason: string,
): Promise<D1PreparedStatement[]> {
  if (
    state.account_id <= 0 ||
    state.blocked === "credentials" ||
    state.credential_alert_active
  )
    return [];
  const nextSeq = (state.credential_alert_seq ?? 0) + 1;
  const safeReason = reason.trim().slice(0, 300) || "V2EX Cookie 或 PAT 已失效";
  const expiresAt = c.now + ALERT_TTL_MS;
  const writes: D1PreparedStatement[] = [];

  if (
    state.enabled &&
    state.blocked !== "pairing" &&
    state.binding_id &&
    state.sender_enc &&
    storageReady(c.env)
  ) {
    const eventID = await digest(
      `v2echo-cf:alert:credentials:${state.account_id}:${nextSeq}`,
    );
    const preview = await seal(c.env, scopeContent(state.account_id, eventID), {
      title: `${state.username ? `@${state.username}` : `账号 #${state.account_id}`} 访问凭据已失效`,
      body: safeReason,
    });
    writes.push(
      c.sql(
        `INSERT OR IGNORE INTO notification_outbox(event_id,account_id,notification_id,binding_id,type,kind,unread,avatar_url,content_enc,created_at,expires_at,updated_at,status,detail)
         VALUES(?,?,NULL,?,'assistant_alert','credentials',0,'',?,?,?,?, 'pending','等待发送凭据失效推送告警')`,
        eventID,
        state.account_id,
        state.binding_id,
        preview,
        c.now,
        expiresAt,
        c.now,
      ),
    );
  }

  if (storageReady(c.env)) {
    const channels = await c.db.one<AlertChannelFlagsRow | undefined>(
      "SELECT webhook_enabled,telegram_enabled,email_enabled,webhook_summary,telegram_summary,email_summary,payload FROM alert_channels WHERE id=1",
    );
    if (channels?.payload) {
      for (const channel of ALERT_CHANNELS) {
        const enabled = channels[`${channel}_enabled` as const] === 1;
        const configured = Boolean(channels[`${channel}_summary` as const]);
        if (!enabled || !configured) continue;
        const dispatchID = await digest(
          `v2echo-cf:ext-alert:${c.id}:${state.account_id}:${nextSeq}:${channel}`,
        );
        writes.push(
          c.sql(
            `INSERT OR IGNORE INTO alert_dispatches(id,notifier_id,account_id,username,channel,alert_kind,reason,status,attempts,next_at,created_at,expires_at,updated_at,last_error,http_status)
             VALUES(?,?,?,?,?,'credentials',?,'pending',0,?,?,?,?, '',NULL)`,
            dispatchID,
            c.id,
            state.account_id,
            state.username,
            channel,
            safeReason,
            c.now,
            c.now,
            expiresAt,
            c.now,
          ),
        );
      }
    }
  }

  return writes;
}

/** Atomically mark `blocked = 'credentials'` and enqueue once-per-incident alerts. */
export async function markCredentialsBlocked(
  c: Context,
  reason: string,
  extraWrites: D1PreparedStatement[] = [],
) {
  const state = await c.state();
  const nextSeq = (state.credential_alert_seq ?? 0) + 1;
  const alertWrites = await credentialsBlockedAlertWrites(c, state, reason);
  await c.save([
    ...extraWrites,
    c.sql(
      "UPDATE notifier SET blocked=CASE WHEN blocked='pairing' THEN 'pairing' ELSE 'credentials' END,credential_alert_seq=CASE WHEN blocked<>'credentials' AND credential_alert_active=0 AND account_id>0 THEN ? ELSE credential_alert_seq END,credential_alert_active=CASE WHEN account_id>0 THEN 1 ELSE credential_alert_active END WHERE id=?",
      nextSeq,
      c.id,
    ),
    ...alertWrites,
  ]);
}

/** Cancel unsent credential alerts when credentials recover so stale alerts never arrive post-fix. */
export function cancelPendingCredentialAlertWrites(
  c: Context,
  accountID: number,
): D1PreparedStatement[] {
  const writes: D1PreparedStatement[] = [
    c.sql(
      "UPDATE alert_dispatches SET status='cancelled',last_error='凭据已恢复，取消待发送告警',updated_at=? WHERE notifier_id=? AND status='pending'",
      c.now,
      c.id,
    ),
  ];
  if (accountID > 0) {
    writes.push(
      c.sql(
        "UPDATE notification_outbox SET status='cancelled',detail='凭据已恢复，取消尚未发送的失效告警',content_enc='',wire=NULL,updated_at=? WHERE account_id=? AND type='assistant_alert' AND status='pending'",
        c.now,
        accountID,
      ),
    );
  }
  return writes;
}

export function expireAlertDispatchWrites(c: Context): D1PreparedStatement {
  return c.sql(
    "UPDATE alert_dispatches SET status='expired',last_error=CASE WHEN last_error='' THEN '已超过告警有效期' ELSE last_error END,updated_at=? WHERE notifier_id=? AND status='pending' AND expires_at<=?",
    c.now,
    c.id,
    c.now,
  );
}

export function pruneAlertDispatchWrites(c: Context): D1PreparedStatement[] {
  return [
    c.sql(
      "DELETE FROM alert_dispatches WHERE id IN (SELECT id FROM alert_dispatches WHERE notifier_id=? AND status<>'pending' AND created_at<? ORDER BY created_at LIMIT 200)",
      c.id,
      c.now - 7 * 86_400_000,
    ),
    c.sql(
      "DELETE FROM alert_dispatches WHERE id IN (SELECT id FROM alert_dispatches WHERE notifier_id=? AND status<>'pending' ORDER BY created_at DESC LIMIT 200 OFFSET 200)",
      c.id,
    ),
  ];
}

/** Drain up to 3 due external alert dispatches for the current account; isolated from main flow. */
export async function dispatchPendingAlerts(c: Context) {
  try {
    const due = await c.db.all<PendingAlertRow>(
      `SELECT id,notifier_id,account_id,username,channel,alert_kind,reason,attempts,created_at,expires_at
       FROM alert_dispatches
       WHERE notifier_id=? AND status='pending' AND next_at<=? AND expires_at>?
       ORDER BY created_at,id LIMIT 3`,
      c.id,
      c.now,
      c.now,
    );
    if (!due.length) return;

    const row = await readAlertChannelsRow(c.db);

    for (const item of due) {
      try {
        const enabled = row[`${item.channel}_enabled` as const] === 1;
        if (!enabled) {
          await c.update(
            "UPDATE alert_dispatches SET status='cancelled',updated_at=?,last_error='告警渠道已停用或清除' WHERE id=? AND status='pending'",
            c.now,
            item.id,
          );
          continue;
        }

        let cfg:
          | WebhookChannelConfig
          | TelegramChannelConfig
          | EmailChannelConfig
          | undefined;
        try {
          cfg = await loadAlertChannelConfig(row, item.channel, c.env);
        } catch {
          await c.update(
            "UPDATE alert_dispatches SET status='failed',attempts=attempts+1,updated_at=?,last_error='告警配置无法解密，请恢复原 NOTIFIER_KEY 或重新保存渠道配置',http_status=NULL WHERE id=? AND status='pending'",
            c.now,
            item.id,
          );
          continue;
        }
        if (!cfg) {
          await c.update(
            "UPDATE alert_dispatches SET status='cancelled',updated_at=?,last_error='告警渠道已停用或清除' WHERE id=? AND status='pending'",
            c.now,
            item.id,
          );
          continue;
        }

        const useProxy = row[`${item.channel}_use_proxy` as const] === 1;
        const payload = {
          accountId: item.account_id,
          username: item.username,
          reason: item.reason,
          occurredAt: item.created_at,
          isTest: false,
        };
        const outcome =
          item.channel === "webhook"
            ? await sendAlertMessage(
                "webhook",
                { ...(cfg as WebhookChannelConfig), use_proxy: useProxy },
                payload,
                c.env,
              )
            : item.channel === "telegram"
              ? await sendAlertMessage(
                  "telegram",
                  { ...(cfg as TelegramChannelConfig), use_proxy: useProxy },
                  payload,
                  c.env,
                )
              : await sendAlertMessage(
                  "email",
                  { ...(cfg as EmailChannelConfig), use_proxy: useProxy },
                  payload,
                  c.env,
                );

        const nextAttempts = item.attempts + 1;
        if (outcome.ok) {
          await c.update(
            "UPDATE alert_dispatches SET status='sent',attempts=?,updated_at=?,last_error='',http_status=? WHERE id=? AND status='pending'",
            nextAttempts,
            c.now,
            outcome.http_status,
            item.id,
          );
        } else if (outcome.retryable && nextAttempts < MAX_ATTEMPTS) {
          const delay =
            RETRY_DELAYS_MS[Math.min(item.attempts, RETRY_DELAYS_MS.length - 1)]!;
          const nextAt = c.now + delay;
          if (nextAt >= item.expires_at) {
            await c.update(
              "UPDATE alert_dispatches SET status='expired',attempts=?,updated_at=?,last_error=?,http_status=? WHERE id=? AND status='pending'",
              nextAttempts,
              c.now,
              outcome.message,
              outcome.http_status,
              item.id,
            );
          } else {
            await c.update(
              "UPDATE alert_dispatches SET attempts=?,next_at=?,updated_at=?,last_error=?,http_status=? WHERE id=? AND status='pending'",
              nextAttempts,
              nextAt,
              c.now,
              outcome.message,
              outcome.http_status,
              item.id,
            );
          }
        } else {
          await c.update(
            "UPDATE alert_dispatches SET status='failed',attempts=?,updated_at=?,last_error=?,http_status=? WHERE id=? AND status='pending'",
            nextAttempts,
            c.now,
            outcome.message,
            outcome.http_status,
            item.id,
          );
        }
      } catch {
        await c.update(
          "UPDATE alert_dispatches SET status='failed',attempts=attempts+1,updated_at=?,last_error='告警发送遇到内部异常，请检查渠道配置',http_status=NULL WHERE id=? AND status='pending'",
          c.now,
          item.id,
        );
      }
    }
  } catch {
    console.error(JSON.stringify({ event: "alert_dispatch_failed" }));
  }
}
