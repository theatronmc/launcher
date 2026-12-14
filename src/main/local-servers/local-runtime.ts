import type { PaperProcess } from "launcher/main/paper/paper-process.ts";
import type { FrontDoor } from "launcher/main/sharing/front-door.ts";
import type { RelayLink } from "launcher/main/sharing/relay-link.ts";
import type { Journal } from "launcher/main/local-servers/local-journal.ts";

/** One local server's persisted journal and everything alive around it in this launcher session. */
export interface LocalRuntime {
  journal: Journal;
  process: PaperProcess;
  frontDoor?: FrontDoor;
  sharing?: RelayLink;
  /** The relay `sharing` was built for, `host:port`. */
  sharingRelay?: string;
  operation?: Promise<void>;
  abort?: AbortController;
  stopping?: Promise<void>;
  progress: number | null;
  message: string | null;
  linked: boolean;
}
