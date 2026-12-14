import {
  Content,
  Icon,
  Item,
  ItemIndicator,
  ItemText,
  Portal,
  Root,
  ScrollDownButton,
  ScrollUpButton,
  Trigger,
  Value,
  Viewport,
} from "@radix-ui/react-select";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronsUpDownIcon,
  ChevronUpIcon,
} from "lucide-react";
import { cn } from "launcher/renderer/lib/cn.ts";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

const SCROLL_BUTTON = "flex cursor-default items-center justify-center py-1";

export function Select({
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  id,
  className,
  "aria-labelledby": labelledBy,
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  "aria-labelledby"?: string;
}) {
  return (
    <Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <Trigger
        id={id}
        aria-labelledby={labelledBy}
        data-slot="select-trigger"
        className={cn(
          "bg-surface-raised data-[placeholder]:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 aria-invalid:ring-destructive flex h-11 w-fit items-center justify-between gap-2 rounded-[28px] border-0 px-4 text-sm whitespace-nowrap transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
          className,
        )}
      >
        <Value data-slot="select-value" placeholder={placeholder} />
        <Icon asChild>
          <ChevronsUpDownIcon className="size-4 opacity-50" />
        </Icon>
      </Trigger>
      <Portal>
        <Content
          data-slot="select-content"
          position="popper"
          align="center"
          className="glass text-popover-foreground relative z-[120] max-h-(--radix-select-content-available-height) min-w-[8rem] origin-(--radix-select-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-[28px] border-0 p-2 shadow-float backdrop-blur-xl data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1"
        >
          <ScrollUpButton className={SCROLL_BUTTON}>
            <ChevronUpIcon className="size-4" />
          </ScrollUpButton>
          <Viewport className="h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)] scroll-my-1 p-1">
            {options.map((option) => (
              <Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                data-slot="select-item"
                className="focus:bg-muted focus:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground relative flex w-full cursor-default items-center gap-2 rounded-[20px] py-1.5 pr-8 pl-3 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2"
              >
                <span className="absolute right-2 flex size-3.5 items-center justify-center">
                  <ItemIndicator>
                    <CheckIcon className="size-4" />
                  </ItemIndicator>
                </span>
                <ItemText>{option.label}</ItemText>
              </Item>
            ))}
          </Viewport>
          <ScrollDownButton className={SCROLL_BUTTON}>
            <ChevronDownIcon className="size-4" />
          </ScrollDownButton>
        </Content>
      </Portal>
    </Root>
  );
}
