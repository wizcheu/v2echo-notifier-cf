import { cn } from '@/lib/utils'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'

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
    <section className="flex flex-col lg:max-w-3xl">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-lg font-medium tracking-tight text-foreground">
            {title}
          </h3>
          {description && (
            <p className="text-sm text-muted-foreground">{description}</p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <Separator className="my-4" />
      <div className="space-y-4">{children}</div>
      {footer && <div className="mt-4">{footer}</div>}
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
        'flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-[0_1px_2px_rgba(15,21,25,0.04)] sm:flex-row sm:items-center sm:justify-between sm:p-5 dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)]',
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
