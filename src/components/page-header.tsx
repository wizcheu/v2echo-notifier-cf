import type { ReactNode } from 'react'
import { Separator } from '@/components/ui/separator'

export function PageHeader({
  title,
  description,
  actions,
  separator = false,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  separator?: boolean
  className?: string
}) {
  return (
    <div className={className}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          {description && (
            <p className="text-sm text-muted-foreground">{description}</p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {separator && <Separator className="mt-4 lg:mt-6" />}
    </div>
  )
}
