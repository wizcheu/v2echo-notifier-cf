import { useState, type SVGProps } from 'react'
import { Root as Radio, Item } from '@radix-ui/react-radio-group'
import { Check, CircleCheck, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { IconLayoutCompact } from '@/assets/custom/icon-layout-compact'
import { IconLayoutDefault } from '@/assets/custom/icon-layout-default'
import { IconLayoutFull } from '@/assets/custom/icon-layout-full'
import { IconSidebarFloating } from '@/assets/custom/icon-sidebar-floating'
import { IconSidebarInset } from '@/assets/custom/icon-sidebar-inset'
import { IconSidebarSidebar } from '@/assets/custom/icon-sidebar-sidebar'
import { IconThemeDark } from '@/assets/custom/icon-theme-dark'
import { IconThemeLight } from '@/assets/custom/icon-theme-light'
import { IconThemeSystem } from '@/assets/custom/icon-theme-system'
import { cn } from '@/lib/utils'
import { useAccent } from '@/context/accent-provider'
import { getThemePreset, THEME_PRESETS } from '@/lib/theme-presets'
import { type Collapsible, useLayout } from '@/context/layout-provider'
import { useTheme } from '@/context/theme-provider'
import { BrandMark } from '@/components/brand-mark'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { useSidebar } from './ui/sidebar'

export function ConfigDrawer() {
  const { setOpen } = useSidebar()
  const { resetTheme } = useTheme()
  const { resetAccent } = useAccent()
  const { resetLayout } = useLayout()

  const handleReset = () => {
    setOpen(true)
    resetTheme()
    resetAccent()
    resetLayout()
  }

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          aria-label="外观与布局"
          className="size-8 rounded-full"
        >
          <SlidersHorizontal className="size-4" aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent className="flex flex-col">
        <SheetHeader className="pb-0 text-start">
          <SheetTitle>外观与布局</SheetTitle>
        </SheetHeader>
        <div className="space-y-6 overflow-y-auto px-4 pt-1 pb-2">
          <ThemeConfig />
          <AccentConfig />
          <SidebarConfig />
          <LayoutConfig />
        </div>
        <SheetFooter className="gap-2">
          <Button
            variant="outline"
            onClick={handleReset}
            aria-label="恢复默认外观与布局"
          >
            <RotateCcw className="size-4" />
            恢复默认
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

function SectionTitle({
  title,
  meta,
  showReset = false,
  onReset,
  resetAriaLabel,
  className,
}: {
  title: string
  meta?: React.ReactNode
  showReset?: boolean
  onReset?: () => void
  resetAriaLabel?: string
  className?: string
}) {
  return (
    <div
      className={cn(
        'mb-2.5 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground',
        className
      )}
    >
      <span>{title}</span>
      {showReset && onReset && (
        <Button
          type="button"
          size="icon"
          variant="secondary"
          className="size-4 rounded-full"
          onClick={onReset}
          aria-label={resetAriaLabel}
        >
          <RotateCcw className="size-2.5" />
        </Button>
      )}
      {meta && <div className="ms-auto">{meta}</div>}
    </div>
  )
}

function RadioGroupItem({
  item,
  isTheme = false,
}: {
  item: {
    value: string
    label: string
    icon: (props: SVGProps<SVGSVGElement>) => React.ReactElement
  }
  isTheme?: boolean
}) {
  return (
    <Item
      value={item.value}
      className="group outline-none transition-transform duration-150 ease-out active:scale-[0.97]"
      aria-label={`选择${item.label}`}
      aria-describedby={`${item.value}-description`}
    >
      <div
        className={cn(
          'relative rounded-lg ring-1 ring-border transition-shadow',
          'group-data-[state=checked]:shadow-xs group-data-[state=checked]:ring-2 group-data-[state=checked]:ring-primary',
          'group-focus-visible:ring-2'
        )}
        role="img"
        aria-hidden="false"
        aria-label={`${item.label}预览`}
      >
        <CircleCheck
          className={cn(
            'size-5 fill-primary stroke-primary-foreground',
            'group-data-[state=unchecked]:hidden',
            'absolute top-0 right-0 translate-x-1/2 -translate-y-1/2'
          )}
          aria-hidden="true"
        />
        <item.icon
          className={cn(
            !isTheme &&
              'fill-primary stroke-primary group-data-[state=unchecked]:fill-muted-foreground group-data-[state=unchecked]:stroke-muted-foreground'
          )}
          aria-hidden="true"
        />
      </div>
      <div
        className="mt-1.5 text-center text-xs text-muted-foreground group-data-[state=checked]:font-medium group-data-[state=checked]:text-brand-ink"
        id={`${item.value}-description`}
      >
        {item.label}
      </div>
    </Item>
  )
}

function ThemeConfig() {
  const { defaultTheme, theme, setTheme } = useTheme()
  return (
    <div>
      <SectionTitle
        title="外观模式"
        showReset={theme !== defaultTheme}
        onReset={() => setTheme(defaultTheme)}
        resetAriaLabel="恢复默认外观模式"
      />
      <Radio
        value={theme}
        onValueChange={setTheme}
        className="grid w-full max-w-md grid-cols-3 gap-3.5"
        aria-label="选择外观模式"
      >
        {[
          { value: 'system', label: '跟随系统', icon: IconThemeSystem },
          { value: 'light', label: '浅色', icon: IconThemeLight },
          { value: 'dark', label: '深色', icon: IconThemeDark },
        ].map((item) => (
          <RadioGroupItem key={item.value} item={item} isTheme />
        ))}
      </Radio>
    </div>
  )
}

function AccentConfig() {
  const { defaultAccent, accent, setAccent, resetAccent } = useAccent()
  const [popSeq, setPopSeq] = useState(0)
  const activePreset = getThemePreset(accent)

  return (
    <div>
      <SectionTitle
        title="主题配色"
        showReset={accent !== defaultAccent}
        onReset={() => {
          resetAccent()
          setPopSeq((n) => n + 1)
        }}
        resetAriaLabel="恢复默认品牌紫"
        meta={
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-tint px-2 py-0.5 text-[11px] font-medium text-brand-ink">
            <BrandMark
              className="size-3.5"
              popKey={popSeq > 0 ? `${accent}-${popSeq}` : undefined}
            />
            {activePreset.label}
          </span>
        }
      />
      <div
        role="radiogroup"
        aria-label="选择主题配色"
        className="grid grid-cols-5 gap-2"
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
              title={item.label}
              onClick={() => {
                setAccent(item.id)
                setPopSeq((n) => n + 1)
              }}
              className={cn(
                'group flex flex-col items-center justify-center gap-1 rounded-lg border py-2 outline-none transition-[transform,border-color,background-color] duration-150 active:scale-[0.95] focus-visible:ring-2 focus-visible:ring-ring',
                selected
                  ? 'border-primary bg-brand-tint'
                  : 'border-border/75 bg-card hover:border-primary/45'
              )}
            >
              <span
                className={cn(
                  'flex size-6 items-center justify-center rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.12)] transition-transform duration-150',
                  selected ? 'scale-105' : 'group-hover:scale-105'
                )}
                style={{ background: `var(--swatch-${item.id})` }}
              >
                {selected && (
                  <Check
                    className="size-3 text-primary-foreground"
                    strokeWidth={2.5}
                    aria-hidden="true"
                  />
                )}
              </span>
              <span
                className={cn(
                  'text-[11px] leading-none',
                  selected
                    ? 'font-medium text-brand-ink'
                    : 'text-muted-foreground'
                )}
              >
                {item.label}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function SidebarConfig() {
  const { defaultVariant, variant, setVariant } = useLayout()
  return (
    <div className="max-md:hidden">
      <SectionTitle
        title="侧栏样式"
        showReset={defaultVariant !== variant}
        onReset={() => setVariant(defaultVariant)}
        resetAriaLabel="恢复默认侧栏样式"
      />
      <Radio
        value={variant}
        onValueChange={setVariant}
        className="grid w-full max-w-md grid-cols-3 gap-3.5"
        aria-label="选择侧栏样式"
      >
        {[
          { value: 'inset', label: '嵌入', icon: IconSidebarInset },
          { value: 'floating', label: '浮动', icon: IconSidebarFloating },
          { value: 'sidebar', label: '标准', icon: IconSidebarSidebar },
        ].map((item) => (
          <RadioGroupItem key={item.value} item={item} />
        ))}
      </Radio>
    </div>
  )
}

function LayoutConfig() {
  const { open, setOpen } = useSidebar()
  const { defaultCollapsible, collapsible, setCollapsible } = useLayout()

  const radioState = open ? 'default' : collapsible

  return (
    <div className="max-md:hidden">
      <SectionTitle
        title="侧栏展开"
        showReset={radioState !== 'default'}
        onReset={() => {
          setOpen(true)
          setCollapsible(defaultCollapsible)
        }}
        resetAriaLabel="恢复默认侧栏展开方式"
      />
      <Radio
        value={radioState}
        onValueChange={(v) => {
          if (v === 'default') {
            setOpen(true)
            return
          }
          setOpen(false)
          setCollapsible(v as Collapsible)
        }}
        className="grid w-full max-w-md grid-cols-3 gap-3.5"
        aria-label="选择侧栏展开方式"
      >
        {[
          { value: 'default', label: '展开', icon: IconLayoutDefault },
          { value: 'icon', label: '紧凑', icon: IconLayoutCompact },
          { value: 'offcanvas', label: '隐藏', icon: IconLayoutFull },
        ].map((item) => (
          <RadioGroupItem key={item.value} item={item} />
        ))}
      </Radio>
    </div>
  )
}
