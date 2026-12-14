import type { ReactNode } from "react";
import { StatCard } from "launcher/renderer/components/stat-card.tsx";
import { cn } from "launcher/renderer/lib/cn.ts";
import type { StatItem } from "launcher/renderer/types/stat-item.ts";

/** A faint panel holding a grid of stat cards, plus any extra grid cells after them. */
export function StatDashboard({
  stats,
  className,
  children,
}: {
  stats: StatItem[];
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "bg-background/40 grid grid-cols-1 gap-4 rounded-[28px] p-4 sm:grid-cols-2 sm:p-5",
        className,
      )}
    >
      {stats.map((stat) => (
        <StatCard key={stat.label} {...stat} />
      ))}
      {children}
    </div>
  );
}
