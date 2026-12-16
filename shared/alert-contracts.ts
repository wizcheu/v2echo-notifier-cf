export type AlertChannelKind = "webhook" | "telegram" | "email";
export type EmailAlertProvider = "resend" | "mailgun" | "brevo";
export type MailgunRegion = "us" | "eu";

export interface AlertDispatchSummary {
  status: "pending" | "sent" | "failed" | "expired" | "cancelled";
  updated_at: number;
  http_status: number | null;
  last_error: string;
  username: string;
}

export interface WebhookChannelStatus {
  configured: boolean;
  enabled: boolean;
  use_proxy: boolean;
  summary: string;
  header_name: string;
  has_header_value: boolean;
  last_dispatch: AlertDispatchSummary | null;
}

export interface TelegramChannelStatus {
  configured: boolean;
  enabled: boolean;
  use_proxy: boolean;
  summary: string;
  chat_id: string;
  api_base: string;
  has_bot_token: boolean;
  last_dispatch: AlertDispatchSummary | null;
}

export interface EmailChannelStatus {
  configured: boolean;
  enabled: boolean;
  use_proxy: boolean;
  summary: string;
  provider: EmailAlertProvider;
  from: string;
  to: string;
  domain: string;
  region: MailgunRegion;
  has_api_key: boolean;
  last_dispatch: AlertDispatchSummary | null;
}

export interface AlertChannelsStatus {
  encryption_ready: boolean;
  updated_at: number;
  webhook: WebhookChannelStatus;
  telegram: TelegramChannelStatus;
  email: EmailChannelStatus;
}

export interface AlertChannelTestResult {
  channel: AlertChannelKind;
  ok: boolean;
  http_status: number | null;
  duration_ms: number;
  via_proxy: boolean;
  message: string;
}
