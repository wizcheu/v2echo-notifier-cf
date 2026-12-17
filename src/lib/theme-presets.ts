export const THEME_ICON_VERSION = '4'

export const THEME_PRESETS = [
  { id: 'violet', label: '品牌紫', light: '#6C5CE7', dark: '#A79BFA' },
  { id: 'ocean', label: '晴蓝', light: '#6399F6', dark: '#6399F6' },
  { id: 'forest', label: '森林', light: '#28704B', dark: '#91CBA6' },
  { id: 'paper', label: '蔷薇', light: '#DB7F7C', dark: '#DB7F7C' },
  { id: 'graphite', label: '暖黄', light: '#F4CC6C', dark: '#F4CC6C' },
  { id: 'scarlet', label: '朱红', light: '#C94F55', dark: '#F09296' },
  { id: 'tangerine', label: '蜜橙', light: '#D17A3D', dark: '#F2AF77' },
  { id: 'lime', label: '青柠', light: '#718C3A', dark: '#B7CF83' },
  { id: 'jade', label: '青玉', light: '#268777', dark: '#7AC9B5' },
  { id: 'cyan', label: '碧青', light: '#2688A6', dark: '#7BCBDD' },
  { id: 'indigo', label: '靛蓝', light: '#4C60B9', dark: '#9DAEF2' },
  { id: 'iris', label: '鸢尾', light: '#9463BD', dark: '#C7A0E6' },
  { id: 'sakura', label: '樱粉', light: '#C75B91', dark: '#ECA0C4' },
  { id: 'cocoa', label: '可可', light: '#956B50', dark: '#D4AD8F' },
  { id: 'slate', label: '石墨', light: '#637180', dark: '#B3C0CD' },
] as const

export type ThemePreset = (typeof THEME_PRESETS)[number]
export type Accent = ThemePreset['id']

export const DEFAULT_ACCENT: Accent = 'violet'

const PRESET_ID_SET = new Set<string>(THEME_PRESETS.map((preset) => preset.id))

const LEGACY_ACCENT_MAP: Record<string, Accent> = {
  neutral: 'violet',
  blue: 'ocean',
  green: 'forest',
  rose: 'sakura',
  orange: 'tangerine',
}

export function normalizeAccent(raw?: string | null): Accent {
  if (!raw) return DEFAULT_ACCENT
  const value = raw.trim().toLowerCase()
  if (PRESET_ID_SET.has(value)) return value as Accent
  return LEGACY_ACCENT_MAP[value] ?? DEFAULT_ACCENT
}

export function getThemePreset(accent: Accent): ThemePreset {
  return (
    THEME_PRESETS.find((preset) => preset.id === accent) ?? THEME_PRESETS[0]
  )
}

export function themeIconPath(
  accent: Accent,
  mode: 'light' | 'dark'
): string {
  return `/icons/themes/${accent}-${mode}.png?v=${THEME_ICON_VERSION}`
}

export function syncBrowserBrandIcons(
  accent: Accent,
  resolvedTheme: 'light' | 'dark'
) {
  if (typeof document === 'undefined' || !document.head) return
  const head = document.head
  const href = themeIconPath(accent, resolvedTheme)

  const current = head.querySelector<HTMLLinkElement>(
    'link[data-dynamic-favicon="1"]'
  )
  if (!current || current.getAttribute('href') !== href) {
    for (const el of Array.from(
      head.querySelectorAll(
        'link[rel="icon"], link[rel="alternate icon"], link[rel="shortcut icon"]'
      )
    )) {
      if (el !== current) el.remove()
    }
    if (current) current.remove()
    const link = document.createElement('link')
    link.rel = 'icon'
    link.type = 'image/png'
    link.sizes = '128x128'
    link.href = href
    link.setAttribute('data-dynamic-favicon', '1')
    head.appendChild(link)
  }

  const touchIcon = head.querySelector<HTMLLinkElement>(
    'link[rel="apple-touch-icon"]'
  )
  if (touchIcon && touchIcon.getAttribute('href') !== href) {
    touchIcon.href = href
  }

  const themeColor = resolvedTheme === 'dark' ? '#0f1519' : '#ffffff'
  const metas = Array.from(
    head.querySelectorAll<HTMLMetaElement>("meta[name='theme-color']")
  )
  if (metas.length > 0) {
    metas[0].removeAttribute('media')
    metas[0].setAttribute('content', themeColor)
    for (let i = 1; i < metas.length; i++) metas[i].remove()
  }
}
