import { ChevronRight } from "lucide-react";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import { cn } from "launcher/renderer/lib/cn.ts";

/** The breadcrumb from the server root down to the current folder. */
export function ExplorerPathBar({
  name,
  path,
  onNavigate,
}: {
  name: string;
  path: string;
  onNavigate: (path: string) => void;
}) {
  const { t } = useLauncherIntl();
  const parts = path ? path.split("/") : [];
  return (
    <nav
      aria-label={t("Shared.explorer.folderPath")}
      className="flex min-h-16 flex-wrap items-center gap-2 px-5 py-4 text-base lg:px-8"
    >
      <button
        type="button"
        className={cn(
          "rounded-lg px-1 py-1 hover:text-primary focus-visible:outline-primary",
          path ? "text-muted-foreground" : "font-medium",
        )}
        onClick={() => {
          onNavigate("");
        }}
      >
        {name}
      </button>
      {parts.map((part, index) => (
        <span key={index} className="flex min-w-0 items-center gap-2">
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          <button
            type="button"
            className="truncate rounded-lg px-1 py-1 font-medium hover:text-primary"
            onClick={() => {
              onNavigate(parts.slice(0, index + 1).join("/"));
            }}
          >
            {part}
          </button>
        </span>
      ))}
    </nav>
  );
}
