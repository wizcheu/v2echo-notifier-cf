import { cn } from '@/lib/utils'
import { Label } from '@/components/ui/label'

export function SettingsSection({
  title,
  description,
  action,
  children,
  footer,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
  children: React.ReactNode
  footer?: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-3 lg:max-w-2xl">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-sm font-semibold tracking-tight text-foreground">
            {title}
          </h3>
          {description && (
            <p className="text-xs text-muted-foreground">{description}</p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className="space-y-3">{children}</div>
      {footer && <div className="pt-1">{footer}</div>}
    </section>
  )
}

export function SettingsRow({
  label,
  description,
  htmlFor,
  children,
  wide = false,
}: {
  label: React.ReactNode
  description?: React.ReactNode
  htmlFor?: string
  children: React.ReactNode
  wide?: boolean
}) {
  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5',
        wide && 'sm:flex-col sm:items-stretch'
      )}
    >
      <div className={cn('space-y-0.5', !wide && 'sm:max-w-md')}>
        <Label htmlFor={htmlFor} className="text-sm font-medium">
          {label}
        </Label>
        {description && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <div className={cn(wide ? 'w-full' : 'shrink-0')}>{children}</div>
    </div>
  )
}
