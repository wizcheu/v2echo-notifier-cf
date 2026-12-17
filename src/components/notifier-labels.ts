import type { NotificationRecord, NotifierState } from '../../shared/contracts'
import type { HttpProxyStatus } from '../../shared/proxy-types'
import type { StatusTone } from '@/components/status-badge'

export function shouldSuggestGateway(
  proxy: Pick<HttpProxyStatus, 'enabled' | 'gateway_bound'> | null,
  detail: string
) {
  return proxy !== null && !proxy.enabled && !proxy.gateway_bound &&
    /V2EX.*(?:HTTP 403|被 Cloudflare 拒绝访问|返回人机验证页)/.test(detail)
}

export const kinds: Record<string, string> = {
  reply: '回复',
  mention: '提及',
  thanks_topic: '主题感谢',
  thanks_reply: '回复感谢',
  favorite: '收藏',
  other: '未识别',
}

export const statuses: Record<string, string> = {
  pending: '等待发送',
  submitted: '服务端已收件',
  unclassified: '等待分类',
  apns_accepted: 'APNs 已接收',
  rejected: '已拒绝',
  expired: '已过期',
  cancelled: '已取消',
}

export const stages: Record<string, string> = {
  idle: '等待下轮检查',
  page: '读取通知分页',
  verify: '复查通知首屏',
  commit: '保存未读候选',
}

const watchTestLabels: Record<string, string> = {
  topic_reply: '关注帖子 · 单条评论',
  topic_replies: '关注帖子 · 多条评论',
  following_topic: '关注成员 · 新帖',
}

export function eventLabel(event: NotificationRecord): string {
  if (event.type === 'assistant_alert') return '凭据失效告警'
  if (event.type === 'watch_update') return '关注更新'
  if (event.type === 'test') {
    const suffix = watchTestLabels[event.kind] ?? kinds[event.kind]
    return suffix ? `测试 · ${suffix}` : '测试通知'
  }
  return kinds[event.kind] ?? '未识别通知'
}

export function eventSourceLabel(event: NotificationRecord): string {
  if (event.type === 'assistant_alert') return '凭据告警'
  if (event.type === 'test') return '测试通知'
  if (event.type === 'watch_update') return '关注动态'
  return '个人通知'
}

export function eventStatusMeta(event: NotificationRecord): {
  label: string
  tone: StatusTone
} {
  const label =
    event.status === 'pending' && event.attempts > 0
      ? '等待重试'
      : (statuses[event.status] ?? event.status)
  const tone: StatusTone =
    event.status === 'rejected' || event.status === 'expired'
      ? 'danger'
      : event.status === 'apns_accepted'
        ? 'success'
        : event.status === 'unclassified'
          ? 'warning'
          : 'neutral'
  return { label, tone }
}

export type NotifierIssue = {
  badgeLabel: string
  title: string
  detail: string
  headerHref: string
  actionHref: string
  actionLabel: string
  blocking: boolean
}

export function notifierIssue(s: NotifierState): NotifierIssue | null {
  const errors = [s.scan_error, s.relay_error, s.watches.error].filter(Boolean)

  if (s.blocked === 'pairing') {
    return {
      badgeLabel: '需重新配对',
      title: 'App 配对已失效，请重新配对',
      detail: errors.join('；') || '推送连接已失效，请在「设备配对」重新扫码连接。',
      headerHref: 'settings-devices',
      actionHref: 'settings-devices',
      actionLabel: '重新配对',
      blocking: true,
    }
  }

  if (s.blocked === 'credentials') {
    return {
      badgeLabel: '凭据需更新',
      title: '访问凭据已失效',
      detail: errors.join('；') || 'V2EX Cookie 或 PAT 已失效，请更新凭据或重新验证。',
      headerHref: 'settings-accounts',
      actionHref: 'settings-accounts',
      actionLabel: '更新凭据',
      blocking: true,
    }
  }

  if (s.blocked === 'deleting') {
    return {
      badgeLabel: '删除未完成',
      title: '账号删除尚未完成',
      detail: errors.join('；') || '该账号正在移除中，请在「账号与凭据」重试删除。',
      headerHref: 'settings-accounts',
      actionHref: 'settings-accounts',
      actionLabel: '前往处理',
      blocking: true,
    }
  }

  if (s.blocked) {
    return {
      badgeLabel: '账号异常',
      title: '账号状态异常',
      detail: errors.join('；') || '请检查账号凭据或设备连接状态。',
      headerHref: 'settings-accounts',
      actionHref: 'settings-accounts',
      actionLabel: '前往处理',
      blocking: true,
    }
  }

  if (!errors.length) return null

  if (s.scan_error) {
    return {
      badgeLabel: '检查异常',
      title: '最近一次检查失败',
      detail: errors.join('；'),
      headerHref: 'overview',
      actionHref: 'checks-scan',
      actionLabel: '查看检查日志',
      blocking: false,
    }
  }

  if (s.relay_error) {
    return {
      badgeLabel: '推送异常',
      title: '推送投递存在异常',
      detail: errors.join('；'),
      headerHref: 'overview',
      actionHref: 'notifications',
      actionLabel: '查看推送记录',
      blocking: false,
    }
  }

  return {
    badgeLabel: '关注同步异常',
    title: '关注规则同步异常',
    detail: errors.join('；'),
    headerHref: 'overview',
    actionHref: 'settings-devices',
    actionLabel: '查看设备配对',
    blocking: false,
  }
}
