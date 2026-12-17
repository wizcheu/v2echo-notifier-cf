import { useEffect, useState } from 'react'
import {
  Bell,
  Palette,
  RefreshCw,
  Send,
  Settings2,
  ShieldAlert,
  Smartphone,
  UserCog,
} from 'lucide-react'
import { time, useStore } from '@/lib/api'
import type { ReleaseCheckState } from '@/hooks/use-release-check'
import {
  validCheckHours,
  validCheckIntervals,
  type CheckPolicy,
} from '../../shared/check-schedule'
import { kinds } from './notifier-labels'
import { CheckSchedule } from './check-schedule'
import { PairingQR } from './pairing-qr'
import { WatchPairing } from './watch-pairing'
import { HttpProxySettings } from './http-proxy-settings'
import { AlertChannelsSettings } from './alert-channels-settings'
import { Quota } from './quota'
import { VersionInfo } from './version-info'
import { CredentialsSettings } from './credentials-settings'
import { Appearance } from './appearance'
import { AccountManagement } from './accounts'
import { SettingsRow, SettingsSection } from './settings-section'
import { PageHeader } from '@/components/page-header'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

const watchTestKinds = [
  { value: 'topic_reply', label: '关注帖子 · 单条评论' },
  { value: 'topic_replies', label: '关注帖子 · 多条评论' },
  { value: 'following_topic', label: '关注成员 · 新帖' },
]
const testKinds = [
  ...Object.entries(kinds)
    .filter(([kind]) => kind !== 'other')
    .map(([value, label]) => ({ value, label })),
  ...watchTestKinds,
]

type SettingsTab =
  | 'notifications'
  | 'accounts'
  | 'devices'
  | 'alerts'
  | 'advanced'
  | 'appearance'

const tabs: Array<{
  value: SettingsTab
  label: string
  icon: typeof Bell
}> = [
  { value: 'notifications', label: '通知策略', icon: Bell },
  { value: 'accounts', label: '账号与凭据', icon: UserCog },
  { value: 'devices', label: '设备配对', icon: Smartphone },
  { value: 'alerts', label: '异常告警', icon: ShieldAlert },
  { value: 'advanced', label: '网络与诊断', icon: Settings2 },
  { value: 'appearance', label: '外观', icon: Palette },
]

const settingsTabHashes: Record<SettingsTab, string> = {
  notifications: 'settings-notifications',
  accounts: 'settings-accounts',
  devices: 'settings-devices',
  alerts: 'settings-alerts',
  advanced: 'settings-advanced',
  appearance: 'settings-appearance',
}

function currentSettingsTab(): SettingsTab {
  const hash = window.location.hash.slice(1)
  if (hash === 'settings-general' || hash === 'settings') return 'notifications'
  if (hash === 'quota' || hash === 'settings-network') return 'advanced'
  return (
    tabs.find((tab) => settingsTabHashes[tab.value] === hash)?.value ??
    'notifications'
  )
}

export function Settings({ releaseCheck }: { releaseCheck: ReleaseCheckState }) {
  const data = useStore((state) => state.data)!
  const s = data.notifier
  const action = useStore((state) => state.action)
  const busy = useStore((state) => state.busy)
  const [tab, setTab] = useState<SettingsTab>(currentSettingsTab)

  useEffect(() => {
    const changed = () => setTab(currentSettingsTab())
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])

  function changeTab(value: SettingsTab) {
    setTab(value)
    window.location.hash = settingsTabHashes[value]
  }

  const pairingInvalid = s.blocked === 'pairing'
  const paired = Boolean(s.binding_id) && !pairingInvalid
  const watchClients = s.watches.clients.length
  const watchConfig = s.watches.config
  const watchAuthMissing = paired && watchClients === 0
  const watchDeviceMissing =
    paired && Boolean(watchConfig) && !watchConfig!.capable_recipient_count
  const credentialsReady =
    data.credentials.cookie && data.credentials.pat && s.storage_ready

  const verificationRetryAt = Math.max(
    data.control.api_until,
    data.control.web_until,
    s.verify_until
  )
  const [now, setNow] = useState(Date.now)
  const verificationCoolingDown =
    verificationRetryAt > Math.max(data.now, now)
  useEffect(() => {
    const delay = verificationRetryAt - Date.now()
    if (delay <= 0) return
    const timer = window.setTimeout(() => setNow(Date.now()), delay)
    return () => window.clearTimeout(timer)
  }, [verificationRetryAt])

  const [pairOpen, setPairOpen] = useState(!s.binding_id || pairingInvalid)
  const [testKind, setTestKind] = useState('reply')
  const [scheduleDraft, setScheduleDraft] = useState<Partial<CheckPolicy>>({})
  const [saving, setSaving] = useState(false)

  const canTest =
    s.storage_ready &&
    Boolean(s.binding_id) &&
    !s.blocked &&
    Boolean(s.enabled)

  const policy = { ...s, ...scheduleDraft }
  const scheduleValid =
    validCheckHours(policy.check_start_hour, policy.check_end_hour) &&
    validCheckIntervals(
      policy.scan_interval_minutes,
      policy.following_interval_minutes,
      policy.topic_interval_minutes
    )
  const scheduleDirty = (
    [
      'check_start_hour',
      'check_end_hour',
      'scan_interval_minutes',
      'following_interval_minutes',
      'topic_interval_minutes',
    ] as const
  ).some((key) => policy[key] !== s[key])

  function resetSchedule() {
    setScheduleDraft({})
    window.requestAnimationFrame(() =>
      document.getElementById('check-start-hour')?.focus()
    )
  }

  async function saveSchedule() {
    if (!scheduleDirty || !scheduleValid || saving) return
    setSaving(true)
    const saved = await action('/notifier/schedule', 'PUT', {
      startHour: policy.check_start_hour,
      endHour: policy.check_end_hour,
      scanIntervalMinutes: policy.scan_interval_minutes,
      followingIntervalMinutes: policy.following_interval_minutes,
      topicIntervalMinutes: policy.topic_interval_minutes,
    })
    setSaving(false)
    if (saved) setScheduleDraft({})
  }

  const hasUpdate = Boolean(releaseCheck.result?.has_update)

  return (
    <div className="flex flex-1 flex-col gap-4 sm:gap-6">
      <PageHeader title="设置" separator />

      <div className="flex flex-1 flex-col gap-6 lg:flex-row lg:gap-10">
        <aside className="lg:sticky lg:top-20 lg:w-48 lg:shrink-0 lg:self-start">
          <div className="md:hidden">
            <Select
              value={tab}
              onValueChange={(value) => changeTab(value as SettingsTab)}
            >
              <SelectTrigger className="h-10 w-full sm:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {tabs.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    <div className="flex items-center gap-2.5">
                      <item.icon className="size-4" />
                      <span>{item.label}</span>
                      {item.value === 'advanced' && hasUpdate && (
                        <span
                          className="size-1.5 rounded-full bg-primary"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <nav
            aria-label="设置分类"
            className="hidden gap-1 md:flex lg:flex-col"
          >
            {tabs.map((item) => {
              const active = tab === item.value
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => changeTab(item.value)}
                  className={cn(
                    buttonVariants({ variant: 'ghost', size: 'sm' }),
                    'h-9 justify-start gap-2.5 rounded-lg px-3 font-medium',
                    active
                      ? 'bg-brand-tint text-brand-ink hover:bg-brand-tint-strong hover:text-brand-ink'
                      : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                  )}
                >
                  <item.icon className="size-4" />
                  <span>{item.label}</span>
                  {item.value === 'advanced' && hasUpdate && (
                    <span
                      title="有可用新版本"
                      aria-label="有可用新版本"
                      className="ms-auto size-2 shrink-0 rounded-full bg-primary"
                    />
                  )}
                </button>
              )
            })}
          </nav>
        </aside>

        <div className="min-w-0 flex-1">
          <div key={tab} className="animate-page-in flex flex-col gap-8">
            {tab === 'notifications' && (
              <>
                <SettingsSection
                  title="通知服务"
                  description="控制当前账号的定时检查与推送总开关。"
                >
                  <SettingsRow
                    label="自动检查与推送"
                    description={
                      !s.enabled &&
                      !(s.storage_ready && Boolean(s.binding_id) && !s.blocked)
                        ? '请先完成账号验证与 App 配对后再开启。'
                        : undefined
                    }
                  >
                    <NotificationServiceSwitch />
                  </SettingsRow>
                </SettingsSection>

                <SettingsSection
                  title="检查时段与频率"
                  description="设置每日北京时间运行时段与常规检查间隔。"
                >
                  <div className="overflow-hidden rounded-2xl border bg-card shadow-[0_1px_2px_rgba(15,21,25,0.04)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)]">
                    <CheckSchedule
                      draft={scheduleDraft}
                      onChange={setScheduleDraft}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/25 px-4 py-3 sm:px-5">
                      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        {scheduleDirty ? (
                          <>
                            <span
                              className="size-1.5 shrink-0 rounded-full bg-amber-500"
                              aria-hidden="true"
                            />
                            <span className="text-foreground">有未保存的更改</span>
                          </>
                        ) : (
                          '无新增自动降频，遇到限流或异常自动退避'
                        )}
                      </p>
                      <div className="flex items-center gap-2">
                        {scheduleDirty && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy || saving}
                            onClick={resetSchedule}
                          >
                            还原
                          </Button>
                        )}
                        <Button
                          size="sm"
                          disabled={busy || !scheduleDirty || !scheduleValid}
                          onClick={() => void saveSchedule()}
                        >
                          {saving && (
                            <RefreshCw className="size-3.5 animate-spin" />
                          )}
                          保存策略
                        </Button>
                      </div>
                    </div>
                  </div>
                </SettingsSection>

                <SettingsSection
                  title="测试推送"
                  description="发送模拟通知验证 APNs 推送链路。"
                >
                  <div className="flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-[0_1px_2px_rgba(15,21,25,0.04)] sm:p-5 dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)]">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Select
                        value={testKind}
                        onValueChange={setTestKind}
                        disabled={busy}
                      >
                        <SelectTrigger
                          id="test-kind"
                          aria-label="测试通知类型"
                          className="h-9 w-full sm:w-56"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {testKinds.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        variant="outline"
                        disabled={busy || !canTest}
                        onClick={() =>
                          void action('/notifier/test', 'POST', {
                            kind: testKind,
                          })
                        }
                      >
                        <Send className="size-3.5" />
                        发送测试通知
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {canTest
                        ? '仅验证 APNs 投递链路，不影响真实未读数。'
                        : '完成设备配对并开启通知服务后可发送测试通知。'}
                    </p>
                  </div>
                </SettingsSection>
              </>
            )}

            {tab === 'accounts' && (
              <>
                <AccountManagement />
                <SettingsSection
                  title="当前账号验证与凭据"
                  description="凭据加密保存在服务端，仅用于当前选中的账号。"
                >
                  {!credentialsReady ? (
                    <Alert variant="destructive">
                      <AlertTitle>访问凭据尚未就绪</AlertTitle>
                      <AlertDescription>
                        {s.storage_ready
                          ? '请补齐 Cookie 与 PAT，验证通过后即可配对 App。'
                          : '请先在 Cloudflare Secrets 配置 NOTIFIER_KEY，再保存访问凭据。'}
                      </AlertDescription>
                    </Alert>
                  ) : s.blocked === 'credentials' ? (
                    <Alert variant="destructive">
                      <AlertTitle>访问凭据已失效</AlertTitle>
                      <AlertDescription>
                        {s.scan_error ||
                          '当前账号的 V2EX Cookie 或 PAT 已失效，请更新凭据或重新验证。'}
                      </AlertDescription>
                    </Alert>
                  ) : s.blocked === 'deleting' ? (
                    <Alert variant="destructive">
                      <AlertTitle>账号删除尚未完成</AlertTitle>
                      <AlertDescription>
                        请在上方已连接账号列表中重试删除以完成撤销。
                      </AlertDescription>
                    </Alert>
                  ) : null}
                  <SettingsRow
                    label={s.username ? `@${s.username}` : '尚未验证 V2EX 账号'}
                    description={
                      verificationCoolingDown
                        ? `验证冷却中，可于 ${time(verificationRetryAt)} 后重试。`
                        : s.verified_at
                          ? `上次验证于 ${time(s.verified_at)}`
                          : '验证账号身份后可绑定接收设备。'
                    }
                  >
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        busy || !s.storage_ready || verificationCoolingDown
                      }
                      onClick={() => void action('/notifier/verify', 'POST')}
                    >
                      {s.verified_at ? '重新验证' : '验证账号'}
                    </Button>
                  </SettingsRow>
                  <CredentialsSettings
                    isCoolingDown={verificationCoolingDown}
                  />
                </SettingsSection>
              </>
            )}

            {tab === 'devices' && (
              <>
                <SettingsSection
                  title="连接状态与授权设备"
                  description="管理已绑定个人提醒的通道及可修改关注规则的 App 设备。"
                >
                  {pairingInvalid && (
                    <Alert variant="destructive">
                      <AlertTitle>旧连接已失效</AlertTitle>
                      <AlertDescription>
                        请在下方重新生成配对二维码并扫码连接。
                      </AlertDescription>
                    </Alert>
                  )}
                  {!pairingInvalid && s.watches.error && (
                    <Alert variant="destructive">
                      <AlertTitle>关注规则同步异常</AlertTitle>
                      <AlertDescription>{s.watches.error}</AlertDescription>
                    </Alert>
                  )}
                  {watchAuthMissing && (
                    <Alert>
                      <AlertTitle>关注管理授权已全部撤销</AlertTitle>
                      <AlertDescription>
                        个人消息提醒仍正常接收；如需在 App 管理关注规则，请重新扫码授权。
                      </AlertDescription>
                    </Alert>
                  )}
                  {watchDeviceMissing && (
                    <Alert>
                      <AlertTitle>
                        {watchConfig?.recipient_count
                          ? '暂无支持关注提醒的接收设备'
                          : '当前无有效推送接收设备'}
                      </AlertTitle>
                      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                        <span>
                          {watchConfig?.recipient_count
                            ? `推送服务当前记录 ${watchConfig.recipient_count} 台个人提醒设备，但支持关注提醒的设备为 0 台；关注成员与关注帖子监测已暂停。`
                            : '推送服务当前记录的有效接收设备为 0 台（可能是 App 已注销推送、重装或切换构建环境），关注成员与关注帖子监测已暂停。请在 V2Echo App 中重新开启或扫码绑定个人远程提醒。'}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void action('/notifier/watch/sync', 'POST')
                          }
                        >
                          <RefreshCw
                            className={cn('size-3.5', busy && 'animate-spin')}
                          />
                          同步连接状态
                        </Button>
                      </AlertDescription>
                    </Alert>
                  )}
                  <SettingsRow
                    label="推送通道"
                    description={
                      s.binding_id && s.paired_at > 0
                        ? `配对于 ${time(s.paired_at)}${
                            watchConfig
                              ? ` · 有效接收设备 ${watchConfig.recipient_count} 台（支持关注 ${watchConfig.capable_recipient_count} 台）`
                              : ''
                          }`
                        : '扫码后自动绑定当前账号的推送通道。'
                    }
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        tone={
                          pairingInvalid
                            ? 'danger'
                            : paired
                              ? 'success'
                              : 'neutral'
                        }
                      >
                        {pairingInvalid
                          ? '连接已失效'
                          : paired
                            ? '个人提醒已连接'
                            : '尚未配对'}
                      </StatusBadge>
                      {watchDeviceMissing && (
                        <StatusBadge tone="warning">待接收设备</StatusBadge>
                      )}
                      {watchAuthMissing && (
                        <StatusBadge tone="warning">
                          关注管理未授权
                        </StatusBadge>
                      )}
                      {paired && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void action('/notifier/watch/sync', 'POST')
                          }
                        >
                          <RefreshCw
                            className={cn('size-3.5', busy && 'animate-spin')}
                          />
                          同步状态
                        </Button>
                      )}
                    </div>
                  </SettingsRow>
                  <WatchPairing />
                </SettingsSection>

                <SettingsSection
                  title={
                    pairingInvalid
                      ? '重新配对 App'
                      : s.binding_id
                        ? '添加接收设备'
                        : '配对 App'
                  }
                  description="在 V2Echo App 的「通知设置 → 个人提醒」中扫描下方二维码。"
                >
                  {s.binding_id && !pairingInvalid ? (
                    <div className="rounded-2xl border bg-card p-4 shadow-[0_1px_2px_rgba(15,21,25,0.04)] sm:p-5 dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)]">
                      <Collapsible open={pairOpen} onOpenChange={setPairOpen}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <p className="text-sm font-medium">新设备配对码</p>
                            <p className="text-xs text-muted-foreground">
                              展开后在另一台设备的 V2Echo App 中扫描即可。
                            </p>
                          </div>
                          <CollapsibleTrigger asChild>
                            <Button variant="outline" size="sm">
                              {pairOpen ? '收起配对二维码' : '添加新设备二维码'}
                            </Button>
                          </CollapsibleTrigger>
                        </div>
                        <CollapsibleContent className="CollapsibleContent pt-4">
                          <div className="border-t pt-4">
                            <PairingQR
                              embedded
                              onPaired={() => setPairOpen(false)}
                            />
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    </div>
                  ) : (
                    <PairingQR onPaired={() => setPairOpen(false)} />
                  )}

                  {!s.binding_id && (
                    <TransferPairing onPaired={() => setPairOpen(false)} />
                  )}
                </SettingsSection>
              </>
            )}

            {tab === 'alerts' && <AlertChannelsSettings />}

            {tab === 'advanced' && (
              <>
                <SettingsSection title="网络出口">
                  <HttpProxySettings />
                </SettingsSection>
                <SettingsSection
                  title="今日配额与诊断"
                  description="按 UTC 统计本助手记录的 Cloudflare 与 V2EX API 用量。"
                >
                  <Quota />
                </SettingsSection>
                <SettingsSection
                  title="版本与更新"
                  description="查看当前运行版本与最新 GitHub 正式版。"
                >
                  <VersionInfo releaseCheck={releaseCheck} />
                </SettingsSection>
              </>
            )}

            {tab === 'appearance' && <Appearance />}
          </div>
        </div>
      </div>
    </div>
  )
}

function NotificationServiceSwitch() {
  const s = useStore((state) => state.data!.notifier)
  const busy = useStore((state) => state.busy)
  const action = useStore((state) => state.action)
  const enabled = Boolean(s.enabled)
  const canEnable = s.storage_ready && Boolean(s.binding_id) && !s.blocked
  return (
    <div className="flex items-center gap-2.5">
      <StatusBadge tone={enabled ? 'success' : 'neutral'}>
        {enabled ? '运行中' : '已暂停'}
      </StatusBadge>
      <Switch
        checked={enabled}
        disabled={busy || (!enabled && !canEnable)}
        onCheckedChange={(checked) =>
          void action('/notifier/config', 'PUT', { enabled: checked })
        }
        aria-label="通知服务开关"
      />
    </div>
  )
}

function TransferPairing({ onPaired }: { onPaired: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-2xl border bg-card p-4 shadow-[0_1px_2px_rgba(15,21,25,0.04)] sm:p-5 dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)]">
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">从旧版通知助手迁移</p>
            <p className="text-xs text-muted-foreground">
              保留原设备配对身份，通过旧助手扫码确认迁移。
            </p>
          </div>
          <CollapsibleTrigger asChild>
            <Button variant="outline" size="sm">
              {open ? '收起迁移选项' : '展开迁移二维码'}
            </Button>
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent className="CollapsibleContent pt-4">
          <div className="border-t pt-4">
            <PairingQR transfer embedded onPaired={onPaired} />
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
