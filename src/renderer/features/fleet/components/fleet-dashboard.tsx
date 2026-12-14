import type { ReactNode } from "react";
import { StatDashboard } from "launcher/renderer/components/stat-dashboard.tsx";
import type { StatItem } from "launcher/renderer/types/stat-item.ts";

export function FleetDashboard({
  stats,
  toolbar,
  children,
}: {
  stats: StatItem[];
  toolbar: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-8">
      <div className="grid gap-4">
        <StatDashboard className="lg:min-h-[420px]" stats={stats} />
      </div>
      {toolbar}
      <div className="bg-background/40 rounded-[28px] p-4 sm:p-5">
        {children}
      </div>
    </div>
  );
}
