import brandIconDark from '@/assets/brand-icon-dark.png'
import brandIconLight from '@/assets/brand-icon-light.png'
import { cn } from '@/lib/utils'

/**
 * Icon Composer 6F-2 Light / M4 Dark BrandViolet app icon for the web UI.
 */
export function BrandMark({
  className,
  label,
}: {
  className?: string
  label?: string
}) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        'relative inline-flex shrink-0 select-none drop-shadow-[0_1px_2px_rgba(15,17,26,0.14)] dark:drop-shadow-[0_2px_6px_rgba(0,0,0,0.55)]',
        className,
      )}
    >
      <img
        src={brandIconLight}
        alt=""
        decoding="async"
        className="block size-full object-contain dark:hidden"
      />
      <img
        src={brandIconDark}
        alt=""
        decoding="async"
        className="hidden size-full object-contain dark:block"
      />
    </span>
  )
}
