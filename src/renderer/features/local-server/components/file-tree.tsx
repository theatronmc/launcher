import { useEffect, useState } from "react";
import {
  asyncDataLoaderFeature,
  hotkeysCoreFeature,
} from "@headless-tree/core";
import { useTree } from "@headless-tree/react";
import { ChevronRight, Folder, FolderOpen, LoaderCircle } from "lucide-react";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import { cn } from "launcher/renderer/lib/cn.ts";

export interface FileTreeEntry {
  id: string;
  name: string;
  /** False only for the placeholder shown while a folder loads. */
  folder: boolean;
}

/** The folder tree: presentation and keyboard navigation only, reads belong to the caller. */
export function FileTree({
  label,
  selectedId,
  loadChildren,
  onSelect,
}: {
  label: string;
  selectedId: string;
  loadChildren: (id: string) => Promise<FileTreeEntry[]>;
  onSelect: (entry: FileTreeEntry) => void;
}) {
  const { t } = useLauncherIntl();
  const [error, setError] = useState<string | null>(null);
  const [rootLoading, setRootLoading] = useState(true);
  const tree = useTree<FileTreeEntry>({
    rootItemId: "",
    getItemName: (item) => item.getItemData().name,
    isItemFolder: (item) => item.getItemData().folder,
    createLoadingItemData: () => ({
      id: "",
      name: t("Shared.explorer.loading"),
      folder: false,
    }),
    dataLoader: {
      getItem: () => ({ id: "", name: label, folder: true }),
      getChildrenWithData: async (id) => {
        try {
          const children = await loadChildren(id);
          return children.map((data) => ({ id: data.id, data }));
        } catch (cause) {
          setError(
            cause instanceof Error
              ? cause.message
              : t("Shared.explorer.folderNotAvailable"),
          );
          return [];
        } finally {
          if (id === "") setRootLoading(false);
        }
      },
    },
    onPrimaryAction: (item) => {
      onSelect(item.getItemData());
    },
    features: [asyncDataLoaderFeature, hotkeysCoreFeature],
  });
  useEffect(() => {
    const parts = selectedId.split("/");
    const ancestors = parts
      .slice(0, -1)
      .map((_, index) => parts.slice(0, index + 1).join("/"));
    if (ancestors.length)
      tree.setState((state) => ({
        ...state,
        expandedItems: [...new Set([...state.expandedItems, ...ancestors])],
      }));
  }, [selectedId, tree]);
  return (
    <div>
      {error && (
        <p role="alert" className="mb-3 text-sm text-status-warning">
          {error} {t("Shared.explorer.tryAgain")}
        </p>
      )}
      {rootLoading && (
        <p role="status" className="px-3 py-4 text-sm text-muted-foreground">
          {t("Shared.explorer.loading")}
        </p>
      )}
      {!rootLoading && !error && tree.getItems().length === 0 && (
        <p className="px-3 py-4 text-sm text-muted-foreground">
          {t("Shared.explorer.noFolders")}
        </p>
      )}
      <div
        {...tree.getContainerProps()}
        aria-label={label}
        className="max-h-[60vh] overflow-auto"
      >
        {tree.getItems().map((item) => {
          const entry = item.getItemData();
          const Icon = item.isLoading()
            ? LoaderCircle
            : item.isExpanded()
              ? FolderOpen
              : Folder;
          return (
            <button
              {...item.getProps()}
              key={item.getId()}
              type="button"
              role="treeitem"
              aria-selected={selectedId === entry.id}
              className={cn(
                "flex w-full min-w-0 items-center gap-3 rounded-xl py-3 pr-3 text-left text-base outline-none hover:bg-surface-raised focus-visible:ring-2 focus-visible:ring-primary",
                selectedId === entry.id && "bg-primary/10 text-foreground",
              )}
              style={{ paddingLeft: 12 + item.getItemMeta().level * 20 }}
            >
              <ChevronRight
                aria-hidden
                className={cn(
                  "size-4 shrink-0 transition-transform",
                  !entry.folder && "invisible",
                  item.isExpanded() && "rotate-90",
                )}
              />
              <Icon
                aria-hidden
                className={cn(
                  "size-[22px] shrink-0",
                  item.isLoading() && "animate-spin",
                  entry.folder && "text-primary",
                )}
              />
              <span className="truncate">{entry.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
