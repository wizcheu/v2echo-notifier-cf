import { useEffect, useRef, useState } from 'react'
import type { VersionCheckResult } from '../../shared/contracts'
import { APP_VERSION } from '../../shared/version'
import { request, useStore } from '@/lib/api'

export interface ReleaseCheckState {
  result: VersionCheckResult | null
  checking: boolean
  error: string
  check: () => void
}

export function useReleaseCheck(): ReleaseCheckState {
  const requestVersion = useStore((state) => state.requestVersion)
  const version = useStore((state) => state.data?.version ?? APP_VERSION)
  const [lastCheck, setLastCheck] = useState<{
    version: string
    result: VersionCheckResult
  } | null>(null)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const checkNow = useRef<() => void>(undefined)

  useEffect(() => {
    let active = true
    let pending = false
    async function check(cache: RequestCache) {
      if (!active || pending) return
      pending = true
      setChecking(true)
      setError('')
      try {
        const release = await request<VersionCheckResult>(
          requestVersion,
          `/version/check?version=${encodeURIComponent(version)}`,
          'GET',
          undefined,
          cache
        )
        if (active) setLastCheck({ version, result: release })
      } catch (e) {
        if (active) {
          setLastCheck(null)
          setError(e instanceof Error ? e.message : '检查更新失败，请稍后重试')
        }
      } finally {
        pending = false
        if (active) setChecking(false)
      }
    }

    function checkWhenVisible() {
      if (document.visibilityState === 'visible') void check('default')
    }
    checkNow.current = () => void check('reload')
    queueMicrotask(checkWhenVisible)
    document.addEventListener('visibilitychange', checkWhenVisible)
    return () => {
      active = false
      checkNow.current = undefined
      document.removeEventListener('visibilitychange', checkWhenVisible)
    }
  }, [requestVersion, version])

  return {
    result: lastCheck?.version === version ? lastCheck.result : null,
    checking,
    error,
    check: () => checkNow.current?.(),
  }
}
