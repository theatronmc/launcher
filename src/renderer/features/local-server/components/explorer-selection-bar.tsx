import { ExternalLink, File, FolderOpen } from "lucide-react";
import type { FormatLocale } from "launcher/shared/core/interface-language.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import {
  formatFileSize,
  formatModified,
} from "launcher/renderer/features/local-server/utils/file-format.ts";
import type { ExplorerEntry } from "launcher/renderer/features/local-server/types/explorer.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

/** The details of the selected entry, with its open and show-in-folder actions. */
export function ExplorerSelectionBar({
  selection,
  itemCount,
  locale,
  busy,
  onOpen,
  onReveal,
}: {
  selection: ExplorerEntry | null;
  itemCount: number;
  locale: FormatLocale;
  busy: boolean;
  onOpen: (path: string) => void;
  onReveal: (path: string) => void;
}) {
  const { t } = useLauncherIntl();
  return (
    <div
      className="m-2 mt-6 flex min-h-24 flex-wrap items-center justify-between gap-4 rounded-[28px] bg-background/60 px-6 py-5"
      aria-label={t("Shared.explorer.selectionDetails")}
    >
      {selection ? (
        <>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <File className="size-7 shrink-0 text-foreground" />
            <div className="min-w-0">
              <p className="truncate text-base font-semibold">
                {selection.name}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {formatFileSize(selection.size, locale)} ·{" "}
                {formatModified(selection.modifiedAt, locale)}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {selection.action === "open" && (
              <Button
                className="h-12 min-w-[160px] rounded-2xl px-6 text-base has-[>svg]:px-6 lg:min-w-[180px]"
                disabled={busy}
                onClick={() => {
                  onOpen(selection.path);
                }}
              >
                <ExternalLink className="size-4" />
                {t("Shared.explorer.openFile")}
              </Button>
            )}
            <Button
              variant="secondary"
              className="h-12 rounded-2xl px-6 text-base has-[>svg]:px-6"
              disabled={busy}
              onClick={() => {
                onReveal(selection.path);
              }}
            >
              <FolderOpen className="size-4" />
              {t("Shared.explorer.showInFolder")}
            </Button>
          </div>
        </>
      ) : (
        <span className="text-xs text-muted-foreground">
          {t("Shared.explorer.itemsSelectFile", { count: itemCount })}
        </span>
      )}
    </div>
  );
}
