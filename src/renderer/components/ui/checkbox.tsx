import type { ComponentProps } from "react";
import { Check } from "lucide-react";
import { cn } from "launcher/renderer/lib/cn.ts";

/** A native checkbox drawn as a filled, borderless control. */
export function Checkbox({
  className,
  ...props
}: Omit<ComponentProps<"input">, "type">) {
  return (
    <span className="relative inline-flex shrink-0">
      <input
        {...props}
        type="checkbox"
        className={cn(
          "peer size-4 cursor-pointer appearance-none rounded-[28px] border-0 bg-surface-raised checked:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
      />
      <Check
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 m-auto size-3 text-primary-foreground opacity-0 peer-checked:opacity-100"
      />
    </span>
  );
}
