import { createContext, useContext, useEffect, useState } from 'react'
import { getCookie, setCookie, removeCookie } from '@/lib/cookies'
import {
  DEFAULT_ACCENT,
  normalizeAccent,
  syncBrowserBrandIcons,
  type Accent,
} from '@/lib/theme-presets'
import { useTheme } from './theme-provider'

const ACCENT_COOKIE_NAME = 'vite-ui-accent'
const ACCENT_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

type AccentContextType = {
  defaultAccent: Accent
  accent: Accent
  setAccent: (accent: Accent) => void
  resetAccent: () => void
}

const AccentContext = createContext<AccentContextType | null>(null)

export function AccentProvider({ children }: { children: React.ReactNode }) {
  const { resolvedTheme } = useTheme()
  const [accent, _setAccent] = useState<Accent>(() =>
    normalizeAccent(getCookie(ACCENT_COOKIE_NAME))
  )

  useEffect(() => {
    window.document.documentElement.setAttribute('data-accent', accent)
  }, [accent])

  useEffect(() => {
    syncBrowserBrandIcons(accent, resolvedTheme)
  }, [accent, resolvedTheme])

  const setAccent = (nextAccent: Accent) => {
    const normalized = normalizeAccent(nextAccent)
    setCookie(ACCENT_COOKIE_NAME, normalized, ACCENT_COOKIE_MAX_AGE)
    _setAccent(normalized)
  }

  const resetAccent = () => {
    removeCookie(ACCENT_COOKIE_NAME)
    _setAccent(DEFAULT_ACCENT)
  }

  return (
    <AccentContext
      value={{
        defaultAccent: DEFAULT_ACCENT,
        accent,
        setAccent,
        resetAccent,
      }}
    >
      {children}
    </AccentContext>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAccent() {
  const context = useContext(AccentContext)
  if (!context) {
    throw new Error('useAccent must be used within an AccentProvider')
  }
  return context
}
