import { useState } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import { useTheme } from '@/context/theme-provider'
import { useAccent } from '@/context/accent-provider'
import {
  DEFAULT_ACCENT,
  getThemePreset,
  THEME_PRESETS,
} from '@/lib/theme-presets'
import { BrandMark } from '@/components/brand-mark'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { SettingsSection } from './settings-section'
import { cn } from '@/lib/utils'

const modes = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
] as const

function Preview({ mode }: { mode: 'system' | 'light' | 'dark' }) {
  if (mode === 'system') {
    return (
      <span className="grid grid-cols-2 overflow-hidden rounded-lg">
        <span className="block min-w-0 space-y-2 overflow-hidden bg-[#f3f4f6] p-2 pe-1">
          <span className="block space-y-1.5 overflow-hidden rounded-s-md bg-white p-1.5 shadow-2xs sm:p-2">
            <span className="block h-1.5 w-3/4 rounded-full bg-primary/85" />
            <span className="block h-1.5 w-11/12 rounded-full bg-[#e3e4e6]" />
          </span>
          <span className="flex items-center gap-1.5 overflow-hidden rounded-s-md bg-white p-1.5 shadow-2xs sm:p-2">
            <span className="block size-2 shrink-0 rounded-full bg-primary sm:size-2.5" />
            <span className="block h-1.5 w-3/4 rounded-full bg-[#e3e4e6]" />
          </span>
        </span>
        <span className="block min-w-0 space-y-2 overflow-hidden bg-[#0f1519] p-2 ps-1">
          <span className="block space-y-1.5 overflow-hidden rounded-e-md bg-[#1a2227] p-1.5 shadow-2xs sm:p-2">
            <span className="block h-1.5 w-3/4 rounded-full bg-primary/85" />
            <span className="block h-1.5 w-11/12 rounded-full bg-[#2c3d46]" />
          </span>
          <span className="flex items-center gap-1.5 overflow-hidden rounded-e-md bg-[#1a2227] p-1.5 shadow-2xs sm:p-2">
            <span className="block size-2 shrink-0 rounded-full bg-primary sm:size-2.5" />
            <span className="block h-1.5 w-3/4 rounded-full bg-[#2c3d46]" />
          </span>
        </span>
      </span>
    )
  }

  const dark = mode === 'dark'
  return (
    <span
      className={cn(
        'block space-y-2 overflow-hidden rounded-lg p-2',
        dark ? 'bg-[#0f1519]' : 'bg-[#f3f4f6]'
      )}
    >
      <span
        className={cn(
          'block space-y-1.5 overflow-hidden rounded-md p-1.5 shadow-2xs sm:p-2',
          dark ? 'bg-[#1a2227]' : 'bg-white'
        )}
      >
        <span className="block h-1.5 w-3/5 rounded-full bg-primary/85" />
        <span
          className={cn(
            'block h-1.5 w-11/12 rounded-full',
            dark ? 'bg-[#2c3d46]' : 'bg-[#e3e4e6]'
          )}
        />
      </span>
      <span
        className={cn(
          'flex items-center gap-1.5 overflow-hidden rounded-md p-1.5 shadow-2xs sm:gap-2 sm:p-2',
          dark ? 'bg-[#1a2227]' : 'bg-white'
        )}
      >
        <span className="block size-2 shrink-0 rounded-full bg-primary sm:size-2.5" />
        <span
          className={cn(
            'block h-1.5 w-4/5 rounded-full',
            dark ? 'bg-[#2c3d46]' : 'bg-[#e3e4e6]'
          )}
        />
      </span>
    </span>
  )
}

export function Appearance() {
  const { theme, resolvedTheme, setTheme } = useTheme()
  const { accent, setAccent, resetAccent } = useAccent()
  const [popSeq, setPopSeq] = useState(0)
  const currentPreset = getThemePreset(accent)
  const modeLabel =
    theme === 'system'
      ? `跟随系统 · ${resolvedTheme === 'dark' ? '深色' : '浅色'}`
      : theme === 'dark'
        ? '深色'
        : '浅色'

  return (
    <SettingsSection
      title="外观"
      action={
        accent !== DEFAULT_ACCENT ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 text-xs text-muted-foreground"
            onClick={() => {
              resetAccent()
              setPopSeq((n) => n + 1)
            }}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            恢复品牌紫
          </Button>
        ) : undefined
      }
    >
      {/* Live App Icon & Browser Favicon Preview — aligned with iOS App */}
      <div className="rounded-2xl border bg-card p-5 shadow-[0_1px_2px_rgba(15,21,25,0.04)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <BrandMark
              className="size-15"
              elevated
              popKey={popSeq > 0 ? `${accent}-${popSeq}` : undefined}
            />
            <div className="space-y-1.5">
              <p className="text-base font-semibold tracking-tight">V2Echo</p>
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge tone="brand">{currentPreset.label}</StatusBadge>
                <StatusBadge tone="neutral">{modeLabel}</StatusBadge>
              </div>
            </div>
          </div>
          <div
            aria-hidden="true"
            className="inline-flex items-center gap-2 rounded-xl border border-border/80 bg-muted/50 px-3 py-2 text-xs text-muted-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:bg-muted/35 dark:shadow-none"
          >
            <BrandMark
              className="size-4"
              popKey={popSeq > 0 ? `tab-${accent}-${popSeq}` : undefined}
            />
            <span className="font-medium text-foreground/85">
              V2Echo 通知助手
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-col divide-y rounded-2xl border bg-card shadow-[0_1px_2px_rgba(15,21,25,0.04)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)]">
        <div className="space-y-3 p-5">
          <p className="text-sm font-medium">外观模式</p>
          <div
            role="radiogroup"
            aria-label="外观模式"
            className="grid max-w-lg grid-cols-3 gap-3.5"
          >
            {modes.map((option) => {
              const selected = theme === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setTheme(option.value)}
                  className="group text-start outline-none active:scale-[0.97] transition-transform duration-150"
                >
                  <span
                    className={cn(
                      'block items-center rounded-xl border-2 p-1.5 transition-[border-color,box-shadow] duration-150 group-focus-visible:ring-2 group-focus-visible:ring-ring',
                      selected
                        ? 'border-primary shadow-xs'
                        : 'border-border/80 hover:border-foreground/25'
                    )}
                  >
                    <Preview mode={option.value} />
                  </span>
                  <span
                    className={cn(
                      'block w-full pt-2 text-center text-xs transition-colors',
                      selected
                        ? 'font-medium text-brand-ink'
                        : 'text-muted-foreground group-hover:text-foreground'
                    )}
                  >
                    {option.label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="space-y-3.5 p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium">主题配色</p>
            <span className="rounded-full bg-brand-tint px-2 py-0.5 text-xs font-medium text-brand-ink tabular-nums">
              {THEME_PRESETS.length} 套
            </span>
          </div>
          <div
            role="radiogroup"
            aria-label="选择主题配色"
            className="grid grid-cols-3 gap-2.5 sm:grid-cols-5"
          >
            {THEME_PRESETS.map((item) => {
              const selected = accent === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={item.label}
                  onClick={() => {
                    setAccent(item.id)
                    setPopSeq((n) => n + 1)
                  }}
                  className={cn(
                    'group flex flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 outline-none transition-[transform,border-color,background-color,box-shadow] duration-150 active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-ring',
                    selected
                      ? 'border-primary bg-brand-tint shadow-2xs'
                      : 'border-border/75 bg-background/60 hover:-translate-y-0.5 hover:border-primary/45 hover:bg-muted/40'
                  )}
                >
                  <span
                    className={cn(
                      'flex size-7 items-center justify-center rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.12)] transition-transform duration-150',
                      selected ? 'scale-105' : 'group-hover:scale-105'
                    )}
                    style={{ background: `var(--swatch-${item.id})` }}
                  >
                    {selected && (
                      <Check
                        className="size-3.5 text-primary-foreground"
                        strokeWidth={2.5}
                        aria-hidden="true"
                      />
                    )}
                  </span>
                  <span
                    className={cn(
                      'text-xs leading-none transition-colors',
                      selected
                        ? 'font-medium text-brand-ink'
                        : 'text-muted-foreground group-hover:text-foreground'
                    )}
                  >
                    {item.label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </SettingsSection>
  )
}
