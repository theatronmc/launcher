import { File, Folder } from "lucide-react";
import type { FormatLocale } from "launcher/shared/core/interface-language.ts";
import {
  formatFileSize,
  formatModified,
} from "launcher/renderer/features/local-server/utils/file-format.ts";
import type { ExplorerEntry } from "launcher/renderer/features/local-server/types/explorer.ts";
import { cn } from "launcher/renderer/lib/cn.ts";

/** One entry: a click selects it, a double click or Enter opens a folder or hands a file off. */
export function ExplorerRow({
  entry,
  selected,
  locale,
  onSelect,
  onActivate,
}: {
  entry: ExplorerEntry;
  selected: boolean;
  locale: FormatLocale;
  onSelect: () => void;
  onActivate: () => void;
}) {
  const Icon = entry.kind === "directory" ? Folder : File;
  return (
    <tr
      className={cn(
        "relative cursor-pointer",
        selected ? "bg-primary/10" : "hover:bg-surface-raised/60",
      )}
    >
      <td className="rounded-l-xl px-3">
        <button
          type="button"
          // The button's ::after covers the whole row, so a click anywhere on it selects the entry.
          className="flex w-full min-w-0 items-center gap-4 py-3 text-left outline-none after:absolute after:inset-0 focus-visible:text-primary"
          onClick={onSelect}
          onDoubleClick={onActivate}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onActivate();
            }
          }}
        >
          <Icon
            className={cn(
              "size-[22px] shrink-0",
              (entry.kind === "directory" || selected) && "text-primary",
            )}
          />
          <span className="truncate">{entry.name}</span>
        </button>
      </td>
      <td className="px-3 text-muted-foreground max-md:rounded-r-xl">
        {formatFileSize(entry.size, locale)}
      </td>
      <td className="hidden truncate rounded-r-xl px-3 text-muted-foreground md:table-cell">
        {formatModified(entry.modifiedAt, locale)}
      </td>
    </tr>
  );
}
