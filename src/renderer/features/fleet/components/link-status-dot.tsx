import type { ServerLinkStatus } from "launcher/shared/core/server-links.ts";
import { cn } from "launcher/renderer/lib/cn.ts";

const DOT: Record<ServerLinkStatus, string> = {
  online: "bg-status-online",
  offline: "bg-status-offline",
  "never-connected": "bg-status-pending",
};

/** The ping animates only while online: motion on a dead server would read as activity. */
export function LinkStatusDot({ status }: { status: ServerLinkStatus }) {
  return (
    <span className="relative flex size-2 shrink-0" aria-hidden>
      {status === "online" && (
        <span className="bg-status-online absolute inline-flex size-full animate-ping rounded-full opacity-60" />
      )}
      <span
        className={cn("relative inline-flex size-2 rounded-full", DOT[status])}
        style={
          status === "online" ? { boxShadow: "var(--glow-online)" } : undefined
        }
      />
    </span>
  );
}
