import type { LocalDirectoryView } from "launcher/shared/local-servers.ts";

export type ExplorerEntry = LocalDirectoryView["entries"][number];

export interface ExplorerDirectory {
  entries: ExplorerEntry[];
  truncated: boolean;
}
