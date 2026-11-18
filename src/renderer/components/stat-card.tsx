import { cn } from "launcher/renderer/lib/cn.ts";
import type { StatItem } from "launcher/renderer/types/stat-item.ts";

/** One metric: icon, label and a big value, on a glass tile. */
export function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  className,
}: StatItem) {
  return (
    <div
      className={cn(
        "glass flex flex-col justify-between gap-4 rounded-2xl p-5",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground flex items-center gap-2 text-xs font-medium tracking-wide uppercase">
          {label}
        </span>
        <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
      </div>
      <div className="min-w-0">
        <div className="text-primary text-5xl font-semibold tabular-nums">
          {value}
        </div>
        {sub && (
          <div
            className="text-muted-foreground mt-1 truncate text-sm"
            title={sub}
          >
            {sub}
          </div>
        )}
      </div>
    </div>
  );
}
