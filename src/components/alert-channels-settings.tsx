import { useState, type ReactNode } from 'react'
import {
  Mail,
  Send,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Webhook,
} from 'lucide-react'
import { performAction, time, useStore } from '@/lib/api'
import type {
  AlertChannelKind,
  AlertChannelTestResult,
  AlertDispatchSummary,
  EmailAlertProvider,
  EmailChannelStatus,
  MailgunRegion,
  TelegramChannelStatus,
  WebhookChannelStatus,
} from '../../shared/alert-contracts'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { SettingsSection } from '@/components/settings-section'
import { StatusBadge, type StatusTone } from '@/components/status-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

const DEFAULT_TELEGRAM_API_BASE = 'https://api.telegram.org'

const dispatchLabels: Record<AlertDispatchSummary['status'], string> = {
  pending: '等待发送',
  sent: '已发送',
  failed: '发送失败',
  expired: '已过期',
  cancelled: '已取消',
}

function channelStatusBadge(configured: boolean, enabled: boolean): {
  label: string
  tone: StatusTone
} {
  if (!configured) return { label: '未配置', tone: 'neutral' }
  return enabled
    ? { label: '已启用', tone: 'success' }
    : { label: '已停用', tone: 'neutral' }
}

function LastDispatchLine({
  dispatch,
}: {
  dispatch: AlertDispatchSummary | null
}) {
  if (!dispatch) return null
  const failed = dispatch.status === 'failed' || dispatch.status === 'expired'
  return (
    <p
      className={cn(
        'truncate text-xs tabular-nums',
        failed ? 'text-destructive' : 'text-muted-foreground'
      )}
    >
      {dispatchLabels[dispatch.status]}
      {dispatch.username ? ` · @${dispatch.username}` : ''}
      {` · ${time(dispatch.updated_at)}`}
      {dispatch.http_status !== null ? ` · HTTP ${dispatch.http_status}` : ''}
      {failed && dispatch.last_error ? ` · ${dispatch.last_error}` : ''}
    </p>
  )
}

function TestResultBanner({ result }: { result: AlertChannelTestResult }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-lg border bg-muted/30 px-3.5 py-2.5 text-xs"
    >
      <p
        className={
          result.ok
            ? 'font-medium text-emerald-700 dark:text-emerald-400'
            : 'font-medium text-destructive'
        }
      >
        测试结果：{result.message}
      </p>
      <p className="mt-0.5 text-muted-foreground tabular-nums">
        {result.via_proxy ? '经全局代理' : '直连'}
        {result.http_status !== null && ` · HTTP ${result.http_status}`}
        {` · ${result.duration_ms} ms`}
      </p>
    </div>
  )
}

interface ChannelCardShellProps {
  icon: typeof Webhook
  title: string
  configured: boolean
  enabled: boolean
  useProxy: boolean
  summary: string
  lastDispatch: AlertDispatchSummary | null
  editing: boolean
  disabled: boolean
  busyOrTesting: boolean
  testing: boolean
  canQuickTest: boolean
  testResult: AlertChannelTestResult | null
  clearing: boolean
  clearTitle: string
  clearDesc: string
  onToggleEdit: () => void
  onToggleEnabled: () => void
  onQuickTest: () => void
  onOpenClear: () => void
  onClearingChange: (open: boolean) => void
  onConfirmClear: () => void
  children?: ReactNode
}

function ChannelCardShell({
  icon: Icon,
  title,
  configured,
  enabled,
  useProxy,
  summary,
  lastDispatch,
  editing,
  disabled,
  busyOrTesting,
  testing,
  canQuickTest,
  testResult,
  clearing,
  clearTitle,
  clearDesc,
  onToggleEdit,
  onToggleEnabled,
  onQuickTest,
  onOpenClear,
  onClearingChange,
  onConfirmClear,
  children,
}: ChannelCardShellProps) {
  const badge = channelStatusBadge(configured, enabled)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4 shadow-[0_1px_2px_rgba(15,21,25,0.04)] sm:p-5 dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)]">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-xl border transition-colors',
              configured && enabled
                ? 'border-brand-border bg-brand-tint text-brand-ink'
                : 'bg-muted/50 text-muted-foreground'
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{title}</span>
              <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
              {configured && useProxy && (
                <StatusBadge tone="neutral">经代理</StatusBadge>
              )}
            </div>
            {summary && (
              <p className="truncate font-mono text-xs text-muted-foreground">
                {summary}
              </p>
            )}
            {configured && <LastDispatchLine dispatch={lastDispatch} />}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {configured && !editing && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!canQuickTest}
                onClick={onQuickTest}
              >
                {testing && <Spinner className="size-3.5" />}
                发送测试
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={onToggleEnabled}
              >
                {enabled ? '停用' : '启用'}
              </Button>
            </>
          )}
          <Button
            type="button"
            size="sm"
            variant={editing ? 'ghost' : 'outline'}
            disabled={disabled}
            onClick={onToggleEdit}
          >
            <SlidersHorizontal className="size-3.5" aria-hidden="true" />
            {editing ? '收起' : configured ? '修改' : '配置'}
          </Button>
          {configured && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-8 text-muted-foreground hover:text-destructive"
              aria-label={`清除${title}配置`}
              disabled={disabled}
              onClick={onOpenClear}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {editing && children}
      {testResult && <TestResultBanner result={testResult} />}

      <ConfirmDialog
        open={clearing}
        onOpenChange={(next) => {
          if (!busyOrTesting) onClearingChange(next)
        }}
        title={clearTitle}
        desc={clearDesc}
        confirmText="确认清除"
        destructive
        isLoading={busyOrTesting}
        handleConfirm={onConfirmClear}
        className="sm:max-w-sm"
      />
    </div>
  )
}

async function runAlertTest(
  channel: AlertChannelKind,
  payload: Record<string, unknown>,
  setTesting: (v: boolean) => void,
  setResult: (v: AlertChannelTestResult | null) => void
) {
  if (useStore.getState().busy) return
  const requestVersion = useStore.getState().requestVersion
  setTesting(true)
  setResult(null)
  try {
    const result = await performAction<AlertChannelTestResult>(
      '/alert-channels/test',
      'POST',
      { channel, ...payload }
    )
    const current = useStore.getState()
    if (current.requestVersion !== requestVersion) return
    if (result && current.message === '操作已完成')
      useStore.setState({ message: '' })
    setResult(result)
  } finally {
    setTesting(false)
  }
}

function ApnsAlertCard() {
  const data = useStore((s) => s.data)
  if (!data) return null
  const s = data.notifier
  const pairingInvalid = s.blocked === 'pairing'
  const paired = Boolean(s.binding_id) && !pairingInvalid
  const ready = paired && Boolean(s.enabled) && s.storage_ready

  let badgeLabel = '自动启用'
  let badgeTone: StatusTone = 'success'
  let actionHref = ''
  let actionLabel = ''
  if (!s.storage_ready) {
    badgeLabel = '密钥不可用'
    badgeTone = 'danger'
  } else if (pairingInvalid) {
    badgeLabel = '需重新配对'
    badgeTone = 'danger'
    actionHref = 'settings-devices'
    actionLabel = '前往配对'
  } else if (!paired) {
    badgeLabel = '未配对'
    badgeTone = 'warning'
    actionHref = 'settings-devices'
    actionLabel = '前往配对'
  } else if (!s.enabled) {
    badgeLabel = '服务已暂停'
    badgeTone = 'neutral'
    actionHref = 'settings-notifications'
    actionLabel = '前往开启'
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4 shadow-[0_1px_2px_rgba(15,21,25,0.04)] sm:p-5 dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)]">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-xl border transition-colors',
            ready
              ? 'border-brand-border bg-brand-tint text-brand-ink'
              : 'bg-muted/50 text-muted-foreground'
          )}
        >
          <Smartphone className="size-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">V2Echo App 推送</span>
            <StatusBadge tone={badgeTone}>{badgeLabel}</StatusBadge>
          </div>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {s.username ? `@${s.username}` : '当前账号'}
            {ready ? ' · 凭据失效时直达设备' : ''}
          </p>
        </div>
      </div>
      {actionHref && (
        <a
          href={`#${actionHref}`}
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
        >
          {actionLabel}
        </a>
      )}
    </div>
  )
}

function WebhookChannelCard({
  status,
  encryptionReady,
  proxyEnabled,
}: {
  status: WebhookChannelStatus
  encryptionReady: boolean
  proxyEnabled: boolean
}) {
  const busy = useStore((s) => s.busy)
  const action = useStore((s) => s.action)
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState('')
  const [headerName, setHeaderName] = useState(
    status.header_name || 'Authorization'
  )
  const [headerValue, setHeaderValue] = useState('')
  const [clearHeaderValue, setClearHeaderValue] = useState(false)
  const [useProxy, setUseProxy] = useState(status.use_proxy)
  const [clearing, setClearing] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<AlertChannelTestResult | null>(
    null
  )

  const busyOrTesting = busy || testing
  const disabled = busyOrTesting || !encryptionReady
  const urlProvided = Boolean(url.trim())
  const needsHeaderDecision =
    urlProvided && status.has_header_value && !clearHeaderValue
  const canSubmit =
    !disabled &&
    (status.configured || urlProvided) &&
    (!needsHeaderDecision || Boolean(headerValue.trim()))

  function openEdit() {
    setUrl('')
    setHeaderName(status.header_name || 'Authorization')
    setHeaderValue('')
    setClearHeaderValue(false)
    setUseProxy(status.use_proxy)
    setTestResult(null)
    setEditing(true)
  }

  function buildDraftPayload(): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      header_name: headerName.trim() || 'Authorization',
      use_proxy: useProxy,
    }
    if (url.trim()) payload.url = url.trim()
    if (clearHeaderValue) {
      payload.clear_header_value = true
    } else if (headerValue.trim()) {
      payload.header_value = headerValue.trim()
    }
    return payload
  }

  async function save(enabled: boolean, remove = false, withDraft = false) {
    setTestResult(null)
    const body = remove
      ? { channel: 'webhook', remove: true }
      : withDraft
        ? { channel: 'webhook', enabled, ...buildDraftPayload() }
        : { channel: 'webhook', enabled }
    if (await action('/alert-channels', 'PUT', body)) {
      setUrl('')
      setHeaderValue('')
      setClearHeaderValue(false)
      setClearing(false)
      setEditing(false)
    }
  }

  return (
    <ChannelCardShell
      icon={Webhook}
      title="通用 Webhook"
      configured={status.configured}
      enabled={status.enabled}
      useProxy={status.use_proxy}
      summary={status.summary}
      lastDispatch={status.last_dispatch}
      editing={editing}
      disabled={disabled}
      busyOrTesting={busyOrTesting}
      testing={testing}
      canQuickTest={!disabled && status.configured}
      testResult={testResult}
      clearing={clearing}
      clearTitle="清除 Webhook 配置？"
      clearDesc="清除后将停止向该 Webhook 发送凭据失效告警。"
      onToggleEdit={() => {
        if (editing) {
          setEditing(false)
          setTestResult(null)
        } else {
          openEdit()
        }
      }}
      onToggleEnabled={() => void save(!status.enabled)}
      onQuickTest={() =>
        void runAlertTest('webhook', {}, setTesting, setTestResult)
      }
      onOpenClear={() => {
        setClearing(true)
        setTestResult(null)
      }}
      onClearingChange={setClearing}
      onConfirmClear={() => void save(false, true)}
    >
      <form
        className="animate-page-in flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5"
        onSubmit={(event) => {
          event.preventDefault()
          if (canSubmit) void save(true, false, true)
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="alert-webhook-url">Webhook 地址</Label>
          <Input
            id="alert-webhook-url"
            type="url"
            value={url}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder={
              status.configured
                ? '已保存，留空沿用原地址'
                : 'https://example.com/webhook'
            }
            onChange={(event) => {
              const next = event.target.value.slice(0, 2048)
              if (status.configured && next.trim() && !url.trim())
                setHeaderValue('')
              setUrl(next)
              setTestResult(null)
            }}
            disabled={disabled}
            required={!status.configured}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="alert-webhook-header-name">认证头名称</Label>
            <Input
              id="alert-webhook-header-name"
              value={headerName}
              autoComplete="off"
              spellCheck={false}
              placeholder="Authorization"
              onChange={(event) => {
                setHeaderName(event.target.value.slice(0, 64))
                setTestResult(null)
              }}
              disabled={disabled || clearHeaderValue}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="alert-webhook-header-value">认证头值</Label>
            <Input
              id="alert-webhook-header-value"
              type="password"
              value={headerValue}
              autoComplete="new-password"
              placeholder={
                clearHeaderValue
                  ? '保存时将移除认证头'
                  : needsHeaderDecision
                    ? '更换地址需重填或移除'
                    : status.has_header_value
                      ? '已保存，留空沿用'
                      : 'Bearer …'
              }
              onChange={(event) => {
                setHeaderValue(event.target.value.slice(0, 1024))
                setTestResult(null)
              }}
              disabled={disabled || clearHeaderValue}
              required={needsHeaderDecision}
            />
          </div>
        </div>
        {status.has_header_value && (
          <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3.5 py-2.5">
            <Label
              htmlFor="alert-webhook-clear-header"
              className="text-xs font-medium"
            >
              移除认证头
            </Label>
            <Switch
              id="alert-webhook-clear-header"
              checked={clearHeaderValue}
              disabled={disabled}
              aria-label="移除 Webhook 认证头"
              onCheckedChange={(checked) => {
                setClearHeaderValue(checked)
                if (checked) setHeaderValue('')
                setTestResult(null)
              }}
            />
          </div>
        )}
        <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3.5 py-2.5">
          <div className="space-y-0.5">
            <Label
              htmlFor="alert-webhook-proxy"
              className="text-xs font-medium"
            >
              经全局代理发送
            </Label>
            {!proxyEnabled && useProxy && (
              <p className="text-[11px] text-muted-foreground">
                全局代理未启用，将回退直连
              </p>
            )}
          </div>
          <Switch
            id="alert-webhook-proxy"
            checked={useProxy}
            disabled={disabled}
            aria-label="Webhook 经全局代理发送"
            onCheckedChange={(checked) => {
              setUseProxy(checked)
              setTestResult(null)
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="submit" size="sm" disabled={!canSubmit}>
            保存并启用
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!canSubmit}
            onClick={() =>
              void runAlertTest(
                'webhook',
                buildDraftPayload(),
                setTesting,
                setTestResult
              )
            }
          >
            {testing && <Spinner className="size-3.5" />}
            发送测试
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busyOrTesting}
            onClick={() => {
              setEditing(false)
              setTestResult(null)
            }}
          >
            取消
          </Button>
        </div>
      </form>
    </ChannelCardShell>
  )
}

function TelegramChannelCard({
  status,
  encryptionReady,
  proxyEnabled,
}: {
  status: TelegramChannelStatus
  encryptionReady: boolean
  proxyEnabled: boolean
}) {
  const busy = useStore((s) => s.busy)
  const action = useStore((s) => s.action)
  const [editing, setEditing] = useState(false)
  const [botToken, setBotToken] = useState('')
  const [chatId, setChatId] = useState(status.chat_id)
  const [apiBase, setApiBase] = useState(status.api_base)
  const [useProxy, setUseProxy] = useState(status.use_proxy)
  const [clearing, setClearing] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<AlertChannelTestResult | null>(
    null
  )

  const busyOrTesting = busy || testing
  const disabled = busyOrTesting || !encryptionReady
  const normalizedBase =
    apiBase.trim().replace(/\/+$/, '') || DEFAULT_TELEGRAM_API_BASE
  const savedBase =
    (status.api_base || DEFAULT_TELEGRAM_API_BASE).replace(/\/+$/, '')
  const apiBaseChanged = status.has_bot_token && normalizedBase !== savedBase
  const tokenRequired = !status.has_bot_token || apiBaseChanged
  const canSubmit =
    !disabled &&
    Boolean(chatId.trim()) &&
    (!tokenRequired || Boolean(botToken.trim()))

  function openEdit() {
    setBotToken('')
    setChatId(status.chat_id)
    setApiBase(status.api_base)
    setUseProxy(status.use_proxy)
    setTestResult(null)
    setEditing(true)
  }

  function buildDraftPayload(): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      chat_id: chatId.trim(),
      api_base: apiBase.trim(),
      use_proxy: useProxy,
    }
    if (botToken.trim()) payload.bot_token = botToken.trim()
    return payload
  }

  async function save(enabled: boolean, remove = false, withDraft = false) {
    setTestResult(null)
    const body = remove
      ? { channel: 'telegram', remove: true }
      : withDraft
        ? { channel: 'telegram', enabled, ...buildDraftPayload() }
        : { channel: 'telegram', enabled }
    if (await action('/alert-channels', 'PUT', body)) {
      setBotToken('')
      setClearing(false)
      setEditing(false)
    }
  }

  return (
    <ChannelCardShell
      icon={Send}
      title="Telegram Bot"
      configured={status.configured}
      enabled={status.enabled}
      useProxy={status.use_proxy}
      summary={status.summary}
      lastDispatch={status.last_dispatch}
      editing={editing}
      disabled={disabled}
      busyOrTesting={busyOrTesting}
      testing={testing}
      canQuickTest={!disabled && status.configured}
      testResult={testResult}
      clearing={clearing}
      clearTitle="清除 Telegram 配置？"
      clearDesc="清除后将停止向该 Telegram 会话发送凭据失效告警。"
      onToggleEdit={() => {
        if (editing) {
          setEditing(false)
          setTestResult(null)
        } else {
          openEdit()
        }
      }}
      onToggleEnabled={() => void save(!status.enabled)}
      onQuickTest={() =>
        void runAlertTest('telegram', {}, setTesting, setTestResult)
      }
      onOpenClear={() => {
        setClearing(true)
        setTestResult(null)
      }}
      onClearingChange={setClearing}
      onConfirmClear={() => void save(false, true)}
    >
      <form
        className="animate-page-in flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5"
        onSubmit={(event) => {
          event.preventDefault()
          if (canSubmit) void save(true, false, true)
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="alert-telegram-token">Bot Token</Label>
            <Input
              id="alert-telegram-token"
              type="password"
              value={botToken}
              autoFocus
              autoComplete="new-password"
              placeholder={
                status.has_bot_token && !apiBaseChanged
                  ? '已保存，留空沿用'
                  : '123456:ABC-DEF…'
              }
              onChange={(event) => {
                setBotToken(event.target.value.slice(0, 256))
                setTestResult(null)
              }}
              disabled={disabled}
              required={tokenRequired}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="alert-telegram-chat-id">Chat ID</Label>
            <Input
              id="alert-telegram-chat-id"
              value={chatId}
              autoComplete="off"
              spellCheck={false}
              placeholder="123456789 或 @channel_name"
              onChange={(event) => {
                setChatId(event.target.value.slice(0, 65))
                setTestResult(null)
              }}
              disabled={disabled}
              required
            />
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="alert-telegram-api-base">API 地址</Label>
          <Input
            id="alert-telegram-api-base"
            type="url"
            value={apiBase}
            autoComplete="off"
            spellCheck={false}
            placeholder={DEFAULT_TELEGRAM_API_BASE}
            onChange={(event) => {
              const next = event.target.value.slice(0, 2048)
              const nextNorm =
                next.trim().replace(/\/+$/, '') || DEFAULT_TELEGRAM_API_BASE
              if (status.has_bot_token && !apiBaseChanged && nextNorm !== savedBase)
                setBotToken('')
              setApiBase(next)
              setTestResult(null)
            }}
            disabled={disabled}
          />
        </div>
        <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3.5 py-2.5">
          <div className="space-y-0.5">
            <Label
              htmlFor="alert-telegram-proxy"
              className="text-xs font-medium"
            >
              经全局代理发送
            </Label>
            {!proxyEnabled && useProxy && (
              <p className="text-[11px] text-muted-foreground">
                全局代理未启用，将回退直连
              </p>
            )}
          </div>
          <Switch
            id="alert-telegram-proxy"
            checked={useProxy}
            disabled={disabled}
            aria-label="Telegram 经全局代理发送"
            onCheckedChange={(checked) => {
              setUseProxy(checked)
              setTestResult(null)
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="submit" size="sm" disabled={!canSubmit}>
            保存并启用
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!canSubmit}
            onClick={() =>
              void runAlertTest(
                'telegram',
                buildDraftPayload(),
                setTesting,
                setTestResult
              )
            }
          >
            {testing && <Spinner className="size-3.5" />}
            发送测试
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busyOrTesting}
            onClick={() => {
              setEditing(false)
              setTestResult(null)
            }}
          >
            取消
          </Button>
        </div>
      </form>
    </ChannelCardShell>
  )
}

function EmailChannelCard({
  status,
  encryptionReady,
  proxyEnabled,
}: {
  status: EmailChannelStatus
  encryptionReady: boolean
  proxyEnabled: boolean
}) {
  const busy = useStore((s) => s.busy)
  const action = useStore((s) => s.action)
  const [editing, setEditing] = useState(false)
  const [provider, setProvider] = useState<EmailAlertProvider>(status.provider)
  const [apiKey, setApiKey] = useState('')
  const [from, setFrom] = useState(status.from)
  const [to, setTo] = useState(status.to)
  const [domain, setDomain] = useState(status.domain)
  const [region, setRegion] = useState<MailgunRegion>(status.region)
  const [useProxy, setUseProxy] = useState(status.use_proxy)
  const [clearing, setClearing] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<AlertChannelTestResult | null>(
    null
  )

  const busyOrTesting = busy || testing
  const disabled = busyOrTesting || !encryptionReady
  const destinationChanged =
    status.has_api_key &&
    (provider !== status.provider ||
      (provider === 'mailgun' && region !== status.region))
  const keyRequired = !status.has_api_key || destinationChanged
  const canSubmit =
    !disabled &&
    Boolean(from.trim()) &&
    Boolean(to.trim()) &&
    (provider !== 'mailgun' || Boolean(domain.trim())) &&
    (!keyRequired || Boolean(apiKey.trim()))

  function openEdit() {
    setProvider(status.provider)
    setApiKey('')
    setFrom(status.from)
    setTo(status.to)
    setDomain(status.domain)
    setRegion(status.region)
    setUseProxy(status.use_proxy)
    setTestResult(null)
    setEditing(true)
  }

  function buildDraftPayload(): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      provider,
      from: from.trim(),
      to: to.trim(),
      use_proxy: useProxy,
    }
    if (provider === 'mailgun') {
      payload.domain = domain.trim()
      payload.region = region
    }
    if (apiKey.trim()) payload.api_key = apiKey.trim()
    return payload
  }

  async function save(enabled: boolean, remove = false, withDraft = false) {
    setTestResult(null)
    const body = remove
      ? { channel: 'email', remove: true }
      : withDraft
        ? { channel: 'email', enabled, ...buildDraftPayload() }
        : { channel: 'email', enabled }
    if (await action('/alert-channels', 'PUT', body)) {
      setApiKey('')
      setClearing(false)
      setEditing(false)
    }
  }

  return (
    <ChannelCardShell
      icon={Mail}
      title="邮件（HTTP API）"
      configured={status.configured}
      enabled={status.enabled}
      useProxy={status.use_proxy}
      summary={status.summary}
      lastDispatch={status.last_dispatch}
      editing={editing}
      disabled={disabled}
      busyOrTesting={busyOrTesting}
      testing={testing}
      canQuickTest={!disabled && status.configured}
      testResult={testResult}
      clearing={clearing}
      clearTitle="清除邮件配置？"
      clearDesc="清除后将停止通过邮件 API 发送凭据失效告警。"
      onToggleEdit={() => {
        if (editing) {
          setEditing(false)
          setTestResult(null)
        } else {
          openEdit()
        }
      }}
      onToggleEnabled={() => void save(!status.enabled)}
      onQuickTest={() =>
        void runAlertTest('email', {}, setTesting, setTestResult)
      }
      onOpenClear={() => {
        setClearing(true)
        setTestResult(null)
      }}
      onClearingChange={setClearing}
      onConfirmClear={() => void save(false, true)}
    >
      <form
        className="animate-page-in flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5"
        onSubmit={(event) => {
          event.preventDefault()
          if (canSubmit) void save(true, false, true)
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="alert-email-provider">服务商</Label>
            <Select
              value={provider}
              disabled={disabled}
              onValueChange={(value) => {
                const next = value as EmailAlertProvider
                if (next !== provider) setApiKey('')
                setProvider(next)
                setTestResult(null)
              }}
            >
              <SelectTrigger id="alert-email-provider" aria-label="邮件服务商">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="resend">Resend</SelectItem>
                <SelectItem value="mailgun">Mailgun</SelectItem>
                <SelectItem value="brevo">Brevo</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="alert-email-api-key">API Key</Label>
            <Input
              id="alert-email-api-key"
              type="password"
              value={apiKey}
              autoComplete="new-password"
              placeholder={
                status.has_api_key && !destinationChanged
                  ? '已保存，留空沿用'
                  : '输入 API Key'
              }
              onChange={(event) => {
                setApiKey(event.target.value.slice(0, 512))
                setTestResult(null)
              }}
              disabled={disabled}
              required={keyRequired}
            />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="alert-email-from">发件人</Label>
            <Input
              id="alert-email-from"
              value={from}
              autoComplete="off"
              spellCheck={false}
              placeholder="V2Echo <alerts@example.com>"
              onChange={(event) => {
                setFrom(event.target.value.slice(0, 256))
                setTestResult(null)
              }}
              disabled={disabled}
              required
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="alert-email-to">收件人</Label>
            <Input
              id="alert-email-to"
              type="email"
              value={to}
              autoComplete="off"
              spellCheck={false}
              placeholder="you@example.com"
              onChange={(event) => {
                setTo(event.target.value.slice(0, 254))
                setTestResult(null)
              }}
              disabled={disabled}
              required
            />
          </div>
        </div>
        {provider === 'mailgun' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="alert-email-domain">发信域名</Label>
              <Input
                id="alert-email-domain"
                value={domain}
                autoComplete="off"
                spellCheck={false}
                placeholder="mg.example.com"
                onChange={(event) => {
                  setDomain(event.target.value.slice(0, 253))
                  setTestResult(null)
                }}
                disabled={disabled}
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="alert-email-region">区域</Label>
              <Select
                value={region}
                disabled={disabled}
                onValueChange={(value) => {
                  const next = value as MailgunRegion
                  if (status.has_api_key && region === status.region && next !== region)
                    setApiKey('')
                  setRegion(next)
                  setTestResult(null)
                }}
              >
                <SelectTrigger id="alert-email-region" aria-label="Mailgun 区域">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="us">美国（us）</SelectItem>
                  <SelectItem value="eu">欧洲（eu）</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3.5 py-2.5">
          <div className="space-y-0.5">
            <Label htmlFor="alert-email-proxy" className="text-xs font-medium">
              经全局代理发送
            </Label>
            {!proxyEnabled && useProxy && (
              <p className="text-[11px] text-muted-foreground">
                全局代理未启用，将回退直连
              </p>
            )}
          </div>
          <Switch
            id="alert-email-proxy"
            checked={useProxy}
            disabled={disabled}
            aria-label="邮件经全局代理发送"
            onCheckedChange={(checked) => {
              setUseProxy(checked)
              setTestResult(null)
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="submit" size="sm" disabled={!canSubmit}>
            保存并启用
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!canSubmit}
            onClick={() =>
              void runAlertTest(
                'email',
                buildDraftPayload(),
                setTesting,
                setTestResult
              )
            }
          >
            {testing && <Spinner className="size-3.5" />}
            发送测试
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busyOrTesting}
            onClick={() => {
              setEditing(false)
              setTestResult(null)
            }}
          >
            取消
          </Button>
        </div>
      </form>
    </ChannelCardShell>
  )
}

export function AlertChannelsSettings() {
  const alerts = useStore((s) => s.alerts)
  const proxy = useStore((s) => s.proxy)
  if (!alerts) return null
  const proxyEnabled = Boolean(proxy?.enabled)

  return (
    <>
      <SettingsSection title="App 推送（APNs）">
        <ApnsAlertCard />
      </SettingsSection>

      <SettingsSection title="外部告警渠道">
        {!alerts.encryption_ready && (
          <Alert variant="destructive">
            <AlertTitle>加密密钥不可用</AlertTitle>
            <AlertDescription>
              服务端尚未配置有效的 NOTIFIER_KEY，暂时无法保存告警渠道配置。
            </AlertDescription>
          </Alert>
        )}
        <WebhookChannelCard
          status={alerts.webhook}
          encryptionReady={alerts.encryption_ready}
          proxyEnabled={proxyEnabled}
        />
        <TelegramChannelCard
          status={alerts.telegram}
          encryptionReady={alerts.encryption_ready}
          proxyEnabled={proxyEnabled}
        />
        <EmailChannelCard
          status={alerts.email}
          encryptionReady={alerts.encryption_ready}
          proxyEnabled={proxyEnabled}
        />
      </SettingsSection>
    </>
  )
}
