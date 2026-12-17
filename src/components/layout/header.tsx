import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'

type HeaderProps = React.HTMLAttributes<HTMLElement> & {
  fixed?: boolean
  ref?: React.Ref<HTMLElement>
}

export function Header({ className, fixed, children, ...props }: HeaderProps) {
  const [offset, setOffset] = useState(0)

  useEffect(() => {
    const onScroll = () => {
      setOffset(document.body.scrollTop || document.documentElement.scrollTop)
    }
    document.addEventListener('scroll', onScroll, { passive: true })
    return () => document.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <header
      className={cn(
        'z-40 h-14 border-b border-transparent transition-[border-color] duration-150',
        fixed && 'header-fixed peer/header sticky top-0 w-[inherit]',
        offset > 8 && fixed && 'border-border/80',
        className
      )}
      {...props}
    >
      <div
        className={cn(
          'relative flex h-full items-center gap-3 px-4 sm:gap-4 sm:px-6',
          offset > 8 &&
            fixed &&
            'after:absolute after:inset-0 after:-z-10 after:bg-background/82 after:backdrop-blur-md md:after:rounded-t-xl'
        )}
      >
        <SidebarTrigger variant="outline" className="size-8 shrink-0 max-md:size-8" />
        <Separator orientation="vertical" className="h-6 shrink-0" />
        {children}
      </div>
    </header>
  )
}
