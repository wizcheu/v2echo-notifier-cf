import type { LucideIcon } from 'lucide-react'
import { ArrowUpRight } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

export function MetricCard({
  label,
  value,
  hint,
  icon: Icon,
  href,
  tone = 'default',
  className,
}: {
  label: string
  value: React.ReactNode
  hint?: React.ReactNode
  icon?: LucideIcon
  href?: string
  tone?: 'default' | 'warning' | 'danger'
  className?: string
}) {
  const content = (
    <Card
      className={cn(
        'gap-3 py-4 transition-[border-color,box-shadow,transform] duration-150',
        href &&
          'group hover:border-brand-border hover:shadow-xs active:scale-[0.99]',
        className
      )}
    >
      <CardHeader className="flex flex-row items-center justify-between space-y-0 px-5 pb-0">
        <CardTitle className="text-xs font-medium text-muted-foreground">
          {label}
        </CardTitle>
        <div className="flex items-center gap-1">
          {href && (
            <ArrowUpRight
              className="size-3.5 -translate-x-0.5 text-brand-ink opacity-0 transition-[transform,opacity] duration-150 group-hover:translate-x-0 group-hover:opacity-100"
              aria-hidden="true"
            />
          )}
          {Icon && (
            <span
              className={cn(
                'grid size-7 place-items-center rounded-lg border border-transparent bg-muted/70 text-muted-foreground transition-colors duration-150',
                href &&
                  'group-hover:border-brand-border group-hover:bg-brand-tint group-hover:text-brand-ink'
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="px-5">
        <div
          className={cn(
            'text-[26px] leading-tight font-bold tracking-tight tabular-nums',
            tone === 'danger' && 'text-destructive',
            tone === 'warning' && 'text-amber-600 dark:text-amber-400'
          )}
        >
          {value}
        </div>
        {hint && (
          <p className="mt-1.5 truncate text-xs text-muted-foreground">{hint}</p>
        )}
      </CardContent>
    </Card>
  )

  return href ? (
    <a
      href={`#${href}`}
      className="block rounded-2xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {content}
    </a>
  ) : (
    content
  )
}
