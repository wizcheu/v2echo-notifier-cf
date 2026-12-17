import { useTheme } from '@/context/theme-provider'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { cn } from '@/lib/utils'

export function ThemeSwitch() {
  const { theme, setTheme } = useTheme()

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8 rounded-full">
          <Sun className="size-4 scale-100 rotate-0 transition-[transform,opacity] duration-200 dark:scale-0 dark:-rotate-90 dark:opacity-0" />
          <Moon className="absolute size-4 scale-0 rotate-90 opacity-0 transition-[transform,opacity] duration-200 dark:scale-100 dark:rotate-0 dark:opacity-100" />
          <span className="sr-only">切换外观模式</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuItem onClick={() => setTheme('light')}>
          <Sun className="size-3.5 text-muted-foreground" aria-hidden="true" />
          浅色
          <Check
            size={14}
            className={cn('ms-auto text-brand-ink', theme !== 'light' && 'hidden')}
          />
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme('dark')}>
          <Moon className="size-3.5 text-muted-foreground" aria-hidden="true" />
          深色
          <Check
            size={14}
            className={cn('ms-auto text-brand-ink', theme !== 'dark' && 'hidden')}
          />
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme('system')}>
          <Monitor className="size-3.5 text-muted-foreground" aria-hidden="true" />
          跟随系统
          <Check
            size={14}
            className={cn('ms-auto text-brand-ink', theme !== 'system' && 'hidden')}
          />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
