import { useAccent } from '@/context/accent-provider'
import { themeIconPath, type Accent } from '@/lib/theme-presets'
import { cn } from '@/lib/utils'

/**
 * Theme-linked V2Echo app icon matching the iOS App & marketing site.
 * Renders paired Light/Dark 128px PNGs with crossfade and optional pop animation.
 */
export function BrandMark({
  className,
  label,
  preset,
  elevated = false,
  popKey,
}: {
  className?: string
  label?: string
  preset?: Accent
  elevated?: boolean
  popKey?: number | string
}) {
  const { accent } = useAccent()
  const activePreset = preset ?? accent
  const lightSrc = themeIconPath(activePreset, 'light')
  const darkSrc = themeIconPath(activePreset, 'dark')

  return (
    <span
      key={popKey}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        'relative inline-flex shrink-0 select-none',
        elevated
          ? 'brand-icon-elevated'
          : 'drop-shadow-[0_1px_2px_rgba(15,21,25,0.14)] dark:drop-shadow-[0_2px_6px_rgba(0,0,0,0.52)]',
        popKey !== undefined && 'animate-icon-pop',
        className
      )}
    >
      <img
        src={lightSrc}
        alt=""
        decoding="async"
        className="block size-full object-contain opacity-100 transition-opacity duration-200 dark:opacity-0"
      />
      <img
        src={darkSrc}
        alt=""
        decoding="async"
        className="pointer-events-none absolute inset-0 block size-full object-contain opacity-0 transition-opacity duration-200 dark:opacity-100"
      />
    </span>
  )
}
