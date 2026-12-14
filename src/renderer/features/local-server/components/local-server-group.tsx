import { Server } from "lucide-react";
import type { LocalServerView } from "launcher/shared/local-servers.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { localStatusKey } from "launcher/renderer/features/local-server/utils/local-status.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

/** A titled list of local servers, each with Stop while it runs and a way to open it. */
export function LocalServerGroup({
  title,
  note,
  servers,
  busy,
  invokeLocked,
  onOpen,
}: {
  title: string;
  note?: string;
  servers: LocalServerView[];
  busy: boolean;
  invokeLocked: InvokeLocked;
  onOpen: (runtimeId: string) => void;
}) {
  const { t } = useLauncherIntl();
  return (
    <section aria-label={title} className="space-y-3">
      <div>
        <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
        {note && (
          <p className="mt-1 text-sm text-muted-foreground leading-relaxed">
            {note}
          </p>
        )}
      </div>
      <ul className="space-y-2">
        {servers.map((local) => (
          <li
            key={local.id}
            className="glass flex items-center gap-3 rounded-[20px] px-4 py-3"
          >
            <Server
              aria-hidden
              className="size-5 shrink-0 text-muted-foreground"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{local.name}</p>
              <p className="text-xs text-muted-foreground">
                {t(localStatusKey(local))}
              </p>
            </div>
            {(local.running || local.busy) && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void invokeLocked({ kind: "stopLocal", runtimeId: local.id })
                }
              >
                {t("LocalServer.stop")}
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              aria-label={t("Fleet.manageLocal", { name: local.name })}
              disabled={busy}
              onClick={() => {
                onOpen(local.id);
              }}
            >
              {t("LocalGroups.manage")}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
