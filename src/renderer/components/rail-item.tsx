import type { ComponentProps } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "launcher/renderer/lib/cn.ts";

/** A navigation button in the left rail: icon over label, accent-coloured while active. */
export function RailItem({
  icon: Icon,
  label,
  active,
  className,
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  icon: LucideIcon;
  label: string;
  active: boolean;
}) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex w-full flex-col items-center gap-1.5 rounded-lg px-1 py-3.5",
        "transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]",
        active ? "text-primary" : "text-muted-foreground hover:text-foreground",
        className,
      )}
      {...props}
    >
      <span className="relative">
        <Icon className="size-7 shrink-0" aria-hidden />
      </span>
      <span className="w-full text-center text-[13px] leading-tight font-medium tracking-tight">
        {label}
      </span>
    </button>
  );
}
