import type { ComponentProps } from "react";
import { cn } from "launcher/renderer/lib/cn.ts";

/**
 * Hand-rolled `role="switch"`: Radix only adds a form hidden input, and nothing here submits a
 * form. The off track uses `border-strong` because an untouched switch is still a control and owes
 * 3:1 non-text contrast.
 */
export function Switch({
  checked,
  onCheckedChange,
  size = "default",
  className,
  ...props
}: Omit<ComponentProps<"button">, "onChange" | "onClick" | "role" | "type"> & {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  /** `lg` for a setting row where the switch is the row's only control. */
  size?: "default" | "lg";
}) {
  const large = size === "lg";
  return (
    <button
      {...props}
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => {
        onCheckedChange(!checked);
      }}
      className={cn(
        "relative inline-flex shrink-0 cursor-pointer items-center rounded-full outline-none",
        "transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        "disabled:cursor-not-allowed disabled:opacity-50",
        large ? "h-7 w-12" : "h-5 w-9",
        checked ? "bg-primary" : "bg-border-strong",
        className,
      )}
    >
      <span
        className={cn(
          "inline-block rounded-full bg-white",
          "transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
          large
            ? checked
              ? "size-6 translate-x-[1.375rem]"
              : "size-6 translate-x-0.5"
            : checked
              ? "size-4 translate-x-[1.125rem]"
              : "size-4 translate-x-0.5",
        )}
      />
    </button>
  );
}
