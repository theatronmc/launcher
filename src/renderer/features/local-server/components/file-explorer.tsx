import { useEffect, useState } from "react";
import { FolderOpen, RefreshCw } from "lucide-react";
import type { FormatLocale } from "launcher/shared/core/interface-language.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { ExplorerPathBar } from "launcher/renderer/features/local-server/components/explorer-path-bar.tsx";
import { ExplorerRow } from "launcher/renderer/features/local-server/components/explorer-row.tsx";
import { ExplorerSelectionBar } from "launcher/renderer/features/local-server/components/explorer-selection-bar.tsx";
import { FileTree } from "launcher/renderer/features/local-server/components/file-tree.tsx";
import type {
  ExplorerDirectory,
  ExplorerEntry,
} from "launcher/renderer/features/local-server/types/explorer.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

const EMPTY: ExplorerDirectory = { entries: [], truncated: false };

/**
 * A server's folder browser. Every read and every handoff to the operating system belongs to the
 * caller, which decides what a path may reach.
 */
export function FileExplorer({
  name,
  loadDirectory,
  onOpen,
  onReveal,
  locale,
}: {
  name: string;
  loadDirectory: (path: string) => Promise<ExplorerDirectory>;
  onOpen: (path: string) => Promise<void>;
  onReveal: (path: string) => Promise<void>;
  locale: FormatLocale;
}) {
  const { t } = useLauncherIntl();
  const [path, setPath] = useState("");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  // Results carry the view they answer, so a stale one is ignored by comparison, not by flags.
  const view = `${String(revision)}:${path}`;
  const [listing, setListing] = useState<{
    view: string;
    directory: ExplorerDirectory;
  } | null>(null);
  const [failure, setFailure] = useState<{
    view: string;
    message: string;
  } | null>(null);
  const [picked, setPicked] = useState<{
    view: string;
    entry: ExplorerEntry;
  } | null>(null);

  useEffect(() => {
    let current = true;
    loadDirectory(path)
      .then((directory) => {
        if (current) setListing({ view, directory });
      })
      .catch((cause: unknown) => {
        if (current)
          setFailure({
            view,
            message:
              cause instanceof Error
                ? cause.message
                : t("Shared.explorer.folderNotAvailable"),
          });
      });
    return () => {
      current = false;
    };
  }, [view, path, loadDirectory, t]);

  const loaded = listing?.view === view;
  const directory = loaded ? listing.directory : EMPTY;
  const error = failure?.view === view ? failure.message : null;
  const selection = picked?.view === view ? picked.entry : null;
  const loading = !loaded && !error;

  async function handOff(open: boolean, target: string) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await (open ? onOpen(target) : onReveal(target));
    } catch (cause) {
      setFailure({
        view,
        message:
          cause instanceof Error
            ? cause.message
            : t("Shared.explorer.fileNotAvailable"),
      });
    } finally {
      setBusy(false);
    }
  }

  function activate(entry: ExplorerEntry) {
    if (entry.kind === "directory") setPath(entry.path);
    else void handOff(entry.action === "open", entry.path);
  }

  return (
    <section className="space-y-5" aria-label={t("Shared.explorer.region")}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">
            {t("Shared.explorer.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{name}</p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              setRevision((value) => value + 1);
            }}
          >
            <RefreshCw className="size-4" />
            {t("Shared.explorer.refresh")}
          </Button>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void handOff(false, path)}
          >
            <FolderOpen className="size-4" />
            {t("Shared.explorer.showFolder")}
          </Button>
        </div>
      </div>
      <div className="grid h-[calc(100dvh-200px-var(--workspace-bottom-inset,0px))] min-h-[360px] max-h-[800px] grid-cols-[minmax(150px,23%)_minmax(0,1fr)] overflow-hidden rounded-[28px] bg-surface">
        <aside
          className="min-w-0 bg-background/70 p-2.5 py-4"
          aria-label={t("Shared.explorer.folders")}
        >
          <FileTree
            key={revision}
            label={t("Shared.explorer.folders")}
            selectedId={path}
            loadChildren={async (folder) => {
              const result = await loadDirectory(folder);
              return result.entries
                .filter((entry) => entry.kind === "directory")
                .map((entry) => ({
                  id: entry.path,
                  name: entry.name,
                  folder: true,
                }));
            }}
            onSelect={(entry) => {
              setPath(entry.id);
            }}
          />
        </aside>
        <div className="flex min-h-0 min-w-0 flex-col">
          <ExplorerPathBar name={name} path={path} onNavigate={setPath} />
          {error && (
            <p role="alert" className="px-6 py-3 text-sm text-status-warning">
              {error}
            </p>
          )}
          <div className="min-h-0 flex-1 overflow-auto px-3 lg:px-5">
            <table
              className="w-full table-fixed text-left text-base"
              aria-label={t("Shared.explorer.folderContents")}
            >
              <thead className="text-sm text-muted-foreground">
                <tr>
                  <th className="w-[60%] px-3 py-3 font-medium md:w-[52%] 2xl:w-[64%]">
                    {t("Shared.explorer.name")}
                  </th>
                  <th className="px-3 py-3 font-medium md:w-[18%] 2xl:w-[16%]">
                    {t("Shared.explorer.size")}
                  </th>
                  <th className="hidden px-3 py-3 font-medium md:table-cell">
                    {t("Shared.explorer.modified")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {directory.entries.map((entry) => (
                  <ExplorerRow
                    key={entry.path}
                    entry={entry}
                    selected={selection?.path === entry.path}
                    locale={locale}
                    onSelect={() => {
                      setPicked({ view, entry });
                    }}
                    onActivate={() => {
                      activate(entry);
                    }}
                  />
                ))}
              </tbody>
            </table>
            {loading && (
              <p role="status" className="p-3 text-sm text-muted-foreground">
                {t("Shared.explorer.loading")}
              </p>
            )}
            {loaded && !error && directory.entries.length === 0 && (
              <p className="p-3 text-sm text-muted-foreground">
                {t("Shared.explorer.emptyFolder")}
              </p>
            )}
            {directory.truncated && (
              <p role="status" className="p-3 text-xs text-muted-foreground">
                {t("Shared.explorer.partialWithReveal")}
              </p>
            )}
          </div>
          <ExplorerSelectionBar
            selection={selection}
            itemCount={directory.entries.length}
            locale={locale}
            busy={busy}
            onOpen={(target) => void handOff(true, target)}
            onReveal={(target) => void handOff(false, target)}
          />
        </div>
      </div>
    </section>
  );
}
