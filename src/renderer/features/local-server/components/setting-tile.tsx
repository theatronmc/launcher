import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export function SettingTile({
  icon: Icon,
  title,
  subtitle,
  control,
  warning = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  control: ReactNode;
  warning?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-4 rounded-[28px] bg-background/60 p-5"
    >
      <div className="flex items-center gap-4">
        <span
          className={
            warning
              ? "grid size-11 shrink-0 place-items-center rounded-full bg-status-warning/15 text-status-warning"
              : "grid size-11 shrink-0 place-items-center rounded-full bg-primary/15 text-primary"
          }
        >
          <Icon aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{title}</h3>
          <p className="truncate text-sm text-muted-foreground">{subtitle}</p>
        </div>
        {control}
      </div>
      {children}
    </section>
  );
}
