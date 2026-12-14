import { cn } from "launcher/renderer/lib/cn.ts";

export function FleetStat({
  label,
  value,
  online = false,
}: {
  label: string;
  value: string;
  online?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-muted-foreground text-[11px] tracking-wide uppercase">
        {label}
      </span>
      <span
        className={cn(
          "truncate font-mono text-sm tabular-nums",
          online ? "text-status-online" : "text-foreground",
        )}
        title={value}
      >
        {value}
      </span>
    </div>
  );
}
