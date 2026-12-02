import { useState } from 'react'
import { ArrowUpRight, Check, Copy, RefreshCw } from 'lucide-react'
import type { ReleaseCheckState } from '@/hooks/use-release-check'
import { time, useStore } from '@/lib/api'
import { APP_VERSION, compareVersions, RELEASES_PAGE_URL } from '../../shared/version'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function VersionInfo({ releaseCheck }: { releaseCheck: ReleaseCheckState }) {
  const { result, checking, error, check } = releaseCheck
  const serverVersion = useStore((state) => state.data?.version)
  const currentVersion = result?.current_version || serverVersion || APP_VERSION
  const [copied, setCopied] = useState(false)

  const updateVersion = result?.has_update ? result.latest_version : null
  const updateCommand = updateVersion
    ? `npm run update -- v${updateVersion}`
    : 'npm run update'

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(updateCommand)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      /* Clipboard API may be unavailable in restricted contexts. */
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">当前版本</span>
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs tabular-nums">
              v{currentVersion}
            </code>
            {result?.latest_version && !result.has_update && (
              compareVersions(currentVersion, result.latest_version) === 0
                ? <StatusBadge tone="success">已是最新</StatusBadge>
                : <StatusBadge>高于正式版 v{result.latest_version}</StatusBadge>
            )}
          </div>
          {result && (
            <p className="text-xs text-muted-foreground">
              上次检查：{time(result.checked_at)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={checking}
            onClick={check}
          >
            <RefreshCw className={cn('size-3.5', checking && 'animate-spin')} />
            {checking ? '检查中…' : '检查更新'}
          </Button>
          <Button size="sm" variant={updateVersion ? 'default' : 'ghost'} asChild>
            <a
              href={result?.release_url ?? RELEASES_PAGE_URL}
              target="_blank"
              rel="noreferrer"
            >
              {updateVersion ? `前往更新 v${updateVersion}` : '发行说明'}
              <ArrowUpRight className="size-3.5" />
            </a>
          </Button>
        </div>
      </div>

      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}

      {result?.note && !error && (
        <p className="text-xs text-muted-foreground">{result.note}</p>
      )}

      {updateVersion && (
        <div className="space-y-2 border-t pt-3">
          <p className="text-xs text-muted-foreground">在本机助手目录运行</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded bg-muted px-2 py-1 font-mono text-xs">
              {updateCommand}
            </code>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleCopy()}
            >
              {copied ? <Check /> : <Copy />}
              {copied ? '已复制' : '复制命令'}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
