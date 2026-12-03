import { UserRound } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { initials } from '@/lib/format'
import { cn } from '@/lib/utils'

export function UserAvatar({
  src,
  name,
  unconfigured = false,
  className,
}: {
  src?: string
  name: string
  unconfigured?: boolean
  className?: string
}) {
  return (
    <Avatar
      className={cn(
        'size-8 rounded-lg ring-1 ring-black/[0.08] dark:ring-white/[0.1]',
        className
      )}
    >
      {src && <AvatarImage src={src} alt={name} />}
      <AvatarFallback className="rounded-[inherit] text-xs font-medium text-muted-foreground">
        {unconfigured ? (
          <UserRound className="size-4" aria-hidden="true" />
        ) : (
          initials(name)
        )}
      </AvatarFallback>
    </Avatar>
  )
}
