import { useCallback } from "react";
import type { LocalServerView } from "launcher/shared/local-servers.ts";
import { FileExplorer } from "launcher/renderer/features/local-server/components/file-explorer.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeUnlocked } from "launcher/renderer/types/launcher.ts";

export function LocalFilesystemPage({
  local,
  invokeUnlocked,
}: {
  local: LocalServerView;
  invokeUnlocked: InvokeUnlocked;
}) {
  const { t, locale } = useLauncherIntl();
  const runtimeId = local.id;

  const request = useCallback(
    async (
      kind: "listLocalDirectory" | "openLocalFile" | "revealLocalPath",
      path: string,
    ) => {
      const result = await invokeUnlocked({ kind, runtimeId, path });
      if (!result.ok) throw new Error(result.message);
      return result;
    },
    [invokeUnlocked, runtimeId],
  );

  const loadDirectory = useCallback(
    async (path: string) => {
      const result = await request("listLocalDirectory", path);
      if (!result.directory) throw new Error(t("Filesystem.unavailable"));
      return result.directory;
    },
    [request, t],
  );

  return (
    <FileExplorer
      name={local.name}
      locale={locale}
      loadDirectory={loadDirectory}
      onOpen={async (path) => {
        await request("openLocalFile", path);
      }}
      onReveal={async (path) => {
        await request("revealLocalPath", path);
      }}
    />
  );
}
